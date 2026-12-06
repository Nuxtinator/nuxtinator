// The consent state machine: idempotent grant/revoke (no event spam), the
// append-only compliance log with fingerprint + value snapshot, a person's
// own opt-out standing against staff, and the canSend delivery gate including
// its suppression interplay.
import { describe, it, expect, afterEach, afterAll, vi } from 'vitest'
import { $fetch } from '@nuxt/test-utils/e2e'
import { randomUUID } from 'node:crypto'
import {
  getHostAdminDb,
  cleanupCrmTestData,
  createCrmOrgWith,
  withOrgHeader,
  type AuthHeaders,
  type TestOrg
} from '../helpers'
import { sql as ksql } from 'kysely'
import { createError } from 'h3'
import { canSend, grantConsent, revokeConsent, type ConsentChangeResult } from '../../server/utils/consent'
import { registerCrmConsentPurpose } from '../../server/utils/crm-registry'
import { channelFingerprint } from '@nuxtinator/records/normalize'
import { createKyselyDb } from '../../../../core/server/utils/db-connection'

const sql = getHostAdminDb()
afterEach(async () => { await cleanupCrmTestData(sql) })

// canSend is not exposed over HTTP (senders call it in-process), so it gets
// a direct Kysely connection on the BYPASSRLS test role. The addresses used
// are unique per test, so cross-org visibility doesn't matter here.
const kdb = createKyselyDb<never>(process.env.TEST_DATABASE_URL!)
type CanSendTx = Parameters<typeof canSend>[0]
const asTx = kdb as unknown as CanSendTx
afterAll(async () => { await kdb.destroy() })

interface ConsentResponse {
  channelId: string
  consents: Array<{ purpose: string, status: string, source: string | null }>
  suppressed: boolean
  changed: boolean
}

async function setupContactWithEmail(email: string): Promise<{
  org: TestOrg
  opts: { headers: { cookie: string, 'x-active-org': string } }
  recordId: string
  channelId: string
}> {
  const { org, auth }: { org: TestOrg, auth: AuthHeaders } = await createCrmOrgWith(sql, ['admin'])
  const opts = withOrgHeader(auth, org.slug)
  const rec = await $fetch<{ id: string }>('/api/records/entries/contacts', {
    method: 'POST',
    body: { fields: { name: `test-crm ${email}` } },
    ...opts
  })
  const channels = await $fetch<{ entries: Array<{ channelId: string }> }>(
    `/api/crm/records/contacts/${rec.id}/channels`,
    {
      method: 'POST',
      body: { channelTypeKey: 'email', fieldKey: 'contact_email', value: email },
      ...opts
    }
  )
  return { org, opts, recordId: rec.id, channelId: channels.entries[0]!.channelId }
}

function postConsent(
  ctx: { opts: object, recordId: string, channelId: string },
  status: 'opt_in' | 'opt_out',
  purpose = 'marketing'
): Promise<ConsentResponse> {
  return $fetch<ConsentResponse>(`/api/crm/records/contacts/${ctx.recordId}/consent`, {
    method: 'POST',
    body: { channelId: ctx.channelId, purpose, status, source: 'form' },
    ...ctx.opts
  })
}

describe('grant/revoke idempotency', () => {
  it('re-asserting the current state writes no event', async () => {
    const ctx = await setupContactWithEmail(`idem-${randomUUID().slice(0, 8)}@example.com`)

    const first = await postConsent(ctx, 'opt_in')
    expect(first.changed).toBe(true)
    expect(first.consents).toEqual([
      expect.objectContaining({ purpose: 'marketing', status: 'opt_in' })
    ])

    const second = await postConsent(ctx, 'opt_in')
    expect(second.changed).toBe(false)

    const events = await sql`
      SELECT id FROM crm_consent_events WHERE channel_id = ${ctx.channelId}
    `
    expect(events).toHaveLength(1)
  })

  it('a state flip appends exactly one more event', async () => {
    const ctx = await setupContactWithEmail(`flip-${randomUUID().slice(0, 8)}@example.com`)
    await postConsent(ctx, 'opt_in')
    const revoked = await postConsent(ctx, 'opt_out')
    expect(revoked.changed).toBe(true)
    expect(revoked.consents[0]!.status).toBe('opt_out')

    const events = await sql`
      SELECT event FROM crm_consent_events WHERE channel_id = ${ctx.channelId} ORDER BY occurred_at ASC
    `
    expect(events.map(e => e.event)).toEqual(['grant', 'revoke'])
  })
})

describe('compliance events', () => {
  it('carry the literal value snapshot and the address fingerprint', async () => {
    const email = `proof-${randomUUID().slice(0, 8)}@example.com`
    const ctx = await setupContactWithEmail(email)
    await postConsent(ctx, 'opt_in')

    const events = await sql`
      SELECT channel_value, address_fingerprint, purpose, event, source
      FROM crm_consent_events WHERE channel_id = ${ctx.channelId}
    `
    expect(events).toHaveLength(1)
    expect(events[0]!.channel_value).toBe(email)
    expect(events[0]!.address_fingerprint).toBe(channelFingerprint('email', email))
    expect(events[0]!).toMatchObject({ purpose: 'marketing', event: 'grant', source: 'form' })
  })

  it('400s on unregistered purposes and unlinked channels', async () => {
    const ctx = await setupContactWithEmail(`bad-${randomUUID().slice(0, 8)}@example.com`)

    const badPurpose = await postConsent(ctx, 'opt_in', 'nonsense').catch(e => e)
    expect(badPurpose.statusCode).toBe(400)

    const unlinked = await $fetch(`/api/crm/records/contacts/${ctx.recordId}/consent`, {
      method: 'POST',
      body: {
        channelId: '00000000-0000-4000-8000-000000000000',
        purpose: 'marketing',
        status: 'opt_in',
        source: 'form'
      },
      ...ctx.opts
    }).catch(e => e)
    expect(unlinked.statusCode).toBe(400)
  })
})

describe('a person\'s own opt-out', () => {
  // The direct calls below run in this process, whose registry starts empty.
  registerCrmConsentPurpose('marketing', { title: 'Marketing' })
  // Nitro's auto-imported createError, for a refusal thrown in this process.
  vi.stubGlobal('createError', createError)

  // The layer's consent functions as a host's person-facing flow calls them:
  // inside the org's scope, with no acting user and the flow's own source.
  function asPerson(orgId: string, change: 'opt_in' | 'opt_out', channelId: string, source: string): Promise<ConsentChangeResult> {
    return kdb.transaction().execute(async (tx) => {
      await ksql`select set_config('app.current_org', ${orgId}, true)`.execute(tx)
      const input = { channelId, purpose: 'marketing', source }
      return change === 'opt_in'
        ? await grantConsent(tx as unknown as CanSendTx, { userId: null }, input)
        : await revokeConsent(tx as unknown as CanSendTx, { userId: null }, input)
    })
  }

  async function marketingState(channelId: string) {
    const rows = await sql`
      SELECT status, source FROM crm_channel_consents WHERE channel_id = ${channelId} AND purpose = 'marketing'
    `
    return rows[0]
  }

  it('refuses a staff opt-in and writes nothing', async () => {
    const ctx = await setupContactWithEmail(`own-${randomUUID().slice(0, 8)}@example.com`)
    await postConsent(ctx, 'opt_in')
    expect((await asPerson(ctx.org.id, 'opt_out', ctx.channelId, 'unsubscribe_page')).changed).toBe(true)

    const refused = await postConsent(ctx, 'opt_in').catch(e => e)
    expect(refused.statusCode).toBe(409)
    expect(refused.data.data).toMatchObject({ code: 'consent_withdrawn' })

    expect(await marketingState(ctx.channelId)).toMatchObject({ status: 'opt_out', source: 'unsubscribe_page' })
    const events = await sql`SELECT event FROM crm_consent_events WHERE channel_id = ${ctx.channelId}`
    expect(events).toHaveLength(2)

    // Other purposes on the address are staff's to record as before.
    expect((await postConsent(ctx, 'opt_in', 'transactional')).changed).toBe(true)
  })

  it('refuses a staff opt-in after a mail provider reported the unsubscribe', async () => {
    const ctx = await setupContactWithEmail(`provider-${randomUUID().slice(0, 8)}@example.com`)
    await postConsent(ctx, 'opt_in')
    await asPerson(ctx.org.id, 'opt_out', ctx.channelId, 'mail:marketing')

    const refused = await postConsent(ctx, 'opt_in').catch(e => e)
    expect(refused.statusCode).toBe(409)
    expect(await marketingState(ctx.channelId)).toMatchObject({ status: 'opt_out' })
  })

  it('refuses a person-facing opt-in from an unverified address', async () => {
    const ctx = await setupContactWithEmail(`unverified-${randomUUID().slice(0, 8)}@example.com`)
    await asPerson(ctx.org.id, 'opt_in', ctx.channelId, 'signup_form')
    await asPerson(ctx.org.id, 'opt_out', ctx.channelId, 'unsubscribe_page')

    const refused = await asPerson(ctx.org.id, 'opt_in', ctx.channelId, 'signup_form').catch(e => e)
    expect(refused.statusCode).toBe(409)
    expect(refused.data).toMatchObject({ code: 'consent_withdrawn' })
    expect(await marketingState(ctx.channelId)).toMatchObject({ status: 'opt_out', source: 'unsubscribe_page' })
  })

  it('lets the person opt back in themselves from a verified address, after which staff can opt them out and in', async () => {
    const ctx = await setupContactWithEmail(`back-${randomUUID().slice(0, 8)}@example.com`)
    await asPerson(ctx.org.id, 'opt_in', ctx.channelId, 'signup_form')
    await asPerson(ctx.org.id, 'opt_out', ctx.channelId, 'unsubscribe_page')
    await sql`UPDATE crm_channels SET verified = true WHERE id = ${ctx.channelId}`

    expect((await asPerson(ctx.org.id, 'opt_in', ctx.channelId, 'signup_form')).changed).toBe(true)
    expect(await marketingState(ctx.channelId)).toMatchObject({ status: 'opt_in', source: 'signup_form' })

    expect((await postConsent(ctx, 'opt_out')).changed).toBe(true)
    expect((await postConsent(ctx, 'opt_in')).changed).toBe(true)
  })

  it('lets staff record an opt-in when there is no withdrawal, or only one staff recorded', async () => {
    const ctx = await setupContactWithEmail(`paper-${randomUUID().slice(0, 8)}@example.com`)
    expect((await postConsent(ctx, 'opt_in')).changed).toBe(true)
    expect((await postConsent(ctx, 'opt_out')).changed).toBe(true)
    expect((await postConsent(ctx, 'opt_in')).changed).toBe(true)

    // Staff can record an opt-out over the person's own opt-in at any time.
    const other = await setupContactWithEmail(`staffout-${randomUUID().slice(0, 8)}@example.com`)
    await asPerson(other.org.id, 'opt_in', other.channelId, 'signup_form')
    expect((await postConsent(other, 'opt_out')).changed).toBe(true)
  })
})

describe('canSend', () => {
  it('requires an explicit opt_in', async () => {
    const email = `cansend-${randomUUID().slice(0, 8)}@example.com`
    const ctx = await setupContactWithEmail(email)
    const input = { channelType: 'email', normalizedValue: email, purpose: 'marketing' }

    // Unknown consent state (no row) is not permission.
    expect(await canSend(asTx, input)).toBe(false)
    // Unclaimed addresses can't be sent to at all.
    expect(await canSend(asTx, { ...input, normalizedValue: 'never-claimed@example.com' })).toBe(false)

    await postConsent(ctx, 'opt_in')
    expect(await canSend(asTx, input)).toBe(true)

    await postConsent(ctx, 'opt_out')
    expect(await canSend(asTx, input)).toBe(false)
  })

  it('suppression vetoes an opt_in and clearing restores it', async () => {
    const email = `suppress-${randomUUID().slice(0, 8)}@example.com`
    const ctx = await setupContactWithEmail(email)
    const input = { channelType: 'email', normalizedValue: email, purpose: 'marketing' }

    await postConsent(ctx, 'opt_in')
    expect(await canSend(asTx, input)).toBe(true)

    await sql`
      INSERT INTO crm_channel_suppressions (channel_id, reason, source, org_id)
      VALUES (${ctx.channelId}, 'hard_bounce', 'test', ${ctx.org.id})
    `
    expect(await canSend(asTx, input)).toBe(false)

    // A cleared suppression no longer blocks (cleared rows stay as history).
    await sql`
      UPDATE crm_channel_suppressions SET cleared_at = now() WHERE channel_id = ${ctx.channelId}
    `
    expect(await canSend(asTx, input)).toBe(true)
  })
})
