// The "consent" filter operator on address fields, through the list
// endpoint's `where` tree: any one address matching is enough, a suppressed
// address isn't opted in, and "none" needs an address without any row for
// the purpose.
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { $fetch } from '@nuxt/test-utils/e2e'
import { createHash, randomUUID } from 'node:crypto'
import { getHostAdminDb, cleanupCrmTestData, createCrmOrgWith, withOrgHeader } from '../helpers'
import { consentFilterOps } from '../../server/utils/consent-filter'
import {
  __resetCrmRegistriesForTests,
  configureCrmConsentPurpose,
  registerCrmConsentPurpose
} from '../../server/utils/crm-registry'

const sql = getHostAdminDb()
afterEach(async () => { await cleanupCrmTestData(sql) })

type Opts = ReturnType<typeof withOrgHeader>
type Status = 'opt_in' | 'opt_out' | 'none'

const hash = (address: string) => createHash('sha256').update(address.trim().toLowerCase(), 'utf8').digest('hex')
const unique = (tag: string) => `${tag}-${randomUUID().slice(0, 8)}@example.com`

async function contact(opts: Opts, name: string, emails: string[]): Promise<{ id: string, channels: Map<string, string> }> {
  const rec = await $fetch<{ id: string }>('/api/records/entries/contacts', {
    method: 'POST', body: { fields: { name: `test-crm ${name}` } }, ...opts
  })
  const channels = new Map<string, string>()
  for (const email of emails) {
    const res = await $fetch<{ entries: Array<{ channelId: string, value: string }> }>(`/api/crm/records/contacts/${rec.id}/channels`, {
      method: 'POST', body: { channelTypeKey: 'email', fieldKey: 'contact_email', value: email }, ...opts
    })
    channels.set(email, res.entries.find(e => e.value === email)!.channelId)
  }
  return { id: rec.id, channels }
}

async function consent(opts: Opts, recordId: string, channelId: string, status: 'opt_in' | 'opt_out', purpose = 'marketing') {
  await $fetch(`/api/crm/records/contacts/${recordId}/consent`, {
    method: 'POST', body: { channelId, purpose, status, source: 'form' }, ...opts
  })
}

async function matching(opts: Opts, status: Status, purpose = 'marketing'): Promise<string[]> {
  const where = { match: 'all', rules: [{ field: 'contact_email', op: 'consent', value: { purpose, status } }] }
  const res = await $fetch<{ items: Array<{ name: string }> }>('/api/records/entries/contacts', {
    query: { where: JSON.stringify(where), limit: 100 }, ...opts
  })
  return res.items.map(i => i.name.replace('test-crm ', '')).sort()
}

describe('consent filter', () => {
  it('matches opted in, opted out and not recorded; suppressed addresses are not opted in', async () => {
    const { org, auth } = await createCrmOrgWith(sql, ['admin'])
    const opts = withOrgHeader(auth, org.slug)

    const yes = await contact(opts, 'yes', [unique('yes')])
    await consent(opts, yes.id, [...yes.channels.values()][0]!, 'opt_in')

    const blocked = await contact(opts, 'blocked', [unique('blocked')])
    const blockedChannel = [...blocked.channels.values()][0]!
    await consent(opts, blocked.id, blockedChannel, 'opt_in')
    await sql`INSERT INTO crm_channel_suppressions (org_id, channel_id, reason, source) VALUES (${org.id}, ${blockedChannel}, 'manual', 'test')`

    const bouncedEmail = unique('bounced')
    const bounced = await contact(opts, 'bounced', [bouncedEmail])
    await consent(opts, bounced.id, [...bounced.channels.values()][0]!, 'opt_in')
    await sql`INSERT INTO mail_suppressions (address_hash, scope, reason, source, occurred_at) VALUES (${hash(bouncedEmail)}, 'global', 'hard_bounce', 'test', now())`

    const no = await contact(opts, 'no', [unique('no')])
    await consent(opts, no.id, [...no.channels.values()][0]!, 'opt_out')

    const other = await contact(opts, 'other', [unique('other')])
    await consent(opts, other.id, [...other.channels.values()][0]!, 'opt_in', 'transactional')

    await contact(opts, 'unasked', [unique('unasked')])
    await contact(opts, 'noaddress', [])

    try {
      expect(await matching(opts, 'opt_in')).toEqual(['yes'])
      expect(await matching(opts, 'opt_out')).toEqual(['no'])
      expect(await matching(opts, 'none')).toEqual(['other', 'unasked'])
      expect(await matching(opts, 'opt_in', 'transactional')).toEqual(['other'])
    } finally {
      await sql`DELETE FROM mail_suppressions WHERE address_hash = ${hash(bouncedEmail)}`
    }
  })

  it('matches a contact when any one of its addresses matches', async () => {
    const { org, auth } = await createCrmOrgWith(sql, ['admin'])
    const opts = withOrgHeader(auth, org.slug)

    const [a1, a2] = [unique('mixed-a'), unique('mixed-b')]
    const mixed = await contact(opts, 'mixed', [a1, a2])
    await consent(opts, mixed.id, mixed.channels.get(a1)!, 'opt_out')
    await consent(opts, mixed.id, mixed.channels.get(a2)!, 'opt_in')

    const [b1, b2] = [unique('half-a'), unique('half-b')]
    const half = await contact(opts, 'half', [b1, b2])
    await consent(opts, half.id, half.channels.get(b1)!, 'opt_in')

    expect(await matching(opts, 'opt_in')).toEqual(['half', 'mixed'])
    expect(await matching(opts, 'opt_out')).toEqual(['mixed'])
    // "Not recorded" needs every address without a row for the purpose.
    expect(await matching(opts, 'none')).toEqual([])
  })

  it('400s on an unknown purpose, a bad status or missing params', async () => {
    const { org, auth } = await createCrmOrgWith(sql, ['admin'])
    const opts = withOrgHeader(auth, org.slug)
    const bad = async (value: unknown) => {
      const where = { match: 'all', rules: [{ field: 'contact_email', op: 'consent', value }] }
      return await $fetch('/api/records/entries/contacts', { query: { where: JSON.stringify(where) }, ...opts }).catch(e => e)
    }
    expect((await bad({ purpose: 'bogus', status: 'opt_in' })).statusCode).toBe(400)
    expect((await bad({ purpose: 'marketing', status: 'maybe' })).statusCode).toBe(400)
    expect((await bad({ purpose: 'marketing' })).statusCode).toBe(400)
    expect((await bad('marketing')).statusCode).toBe(400)

    const onName = { match: 'all', rules: [{ field: 'name', op: 'consent', value: { purpose: 'marketing', status: 'opt_in' } }] }
    const err = await $fetch('/api/records/entries/contacts', { query: { where: JSON.stringify(onName) }, ...opts }).catch(e => e)
    expect(err.statusCode).toBe(400)
  })

  it('is offered on address fields with the registered purposes', async () => {
    const { org, auth } = await createCrmOrgWith(sql, ['admin'])
    const opts = withOrgHeader(auth, org.slug)
    const res = await $fetch<{ fields: Array<{ key: string, filterOps?: Array<{ op: string, params: Array<{ key: string, choices: Array<{ value: string }> }> }> }> }>(
      '/api/records/schema/types/contacts/fields', opts
    )
    const email = res.fields.find(f => f.key === 'contact_email')!
    expect(email.filterOps?.map(o => o.op)).toEqual(['consent'])
    expect(email.filterOps![0]!.params.map(p => [p.key, p.choices.map(c => c.value)])).toEqual([
      ['purpose', ['marketing', 'transactional']],
      ['status', ['opt_in', 'opt_out', 'none']]
    ])
    expect(res.fields.find(f => f.key === 'name')?.filterOps).toBeUndefined()
  })
})

describe('consentFilterOps', () => {
  beforeEach(() => {
    __resetCrmRegistriesForTests()
    registerCrmConsentPurpose('marketing', { title: 'Marketing' })
    registerCrmConsentPurpose('transactional', { title: 'Transactional' })
  })

  it('leaves out hidden purposes', () => {
    configureCrmConsentPurpose('transactional', { hidden: true })
    expect(consentFilterOps()[0]!.params[0]!.choices).toEqual([{ value: 'marketing', label: 'Marketing' }])
  })

  it('offers no operator when every purpose is hidden', () => {
    configureCrmConsentPurpose('marketing', { hidden: true })
    configureCrmConsentPurpose('transactional', { hidden: true })
    expect(consentFilterOps()).toEqual([])
  })
})
