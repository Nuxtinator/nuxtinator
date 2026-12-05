// A communication_channel field declared `single` holds one address: the
// channels route, record create and patch, and the MCP tools refuse a second,
// correcting the existing one still works, and the schema endpoint reports the
// option to the channel widget. Without the option a field takes any number.
import { describe, it, expect, afterEach } from 'vitest'
import { $fetch } from '@nuxt/test-utils/e2e'
import { randomUUID } from 'node:crypto'
import {
  getHostAdminDb,
  cleanupCrmTestData,
  createCrmOrgWith,
  withOrgHeader,
  issueMcpBearer,
  callMcpTool
} from '../helpers'

interface ChannelEntry {
  linkId: string
  channelId: string
  value: string
}

interface ChannelsResponse {
  fieldKey: string
  entries: ChannelEntry[]
}

interface RecordResponse {
  id: string
  fields: { contact_email: ChannelEntry[], contact_phone: ChannelEntry[] }
}

type Opts = ReturnType<typeof withOrgHeader>

const sql = getHostAdminDb()

// Registers contacts again with the option on its email field, as a host's Nitro plugin does.
async function limitEmailToOne(single: boolean): Promise<void> {
  await $fetch('/api/_test/crm-single-email', { method: 'POST', body: { single } })
}

afterEach(async () => {
  await limitEmailToOne(false)
  await cleanupCrmTestData(sql)
})

function email(tag: string): string {
  return `test-crm-${tag}-${randomUUID().slice(0, 8)}@example.org`
}

function createContact(opts: Opts, fields: Record<string, unknown>): Promise<RecordResponse> {
  return $fetch<RecordResponse>('/api/records/entries/contacts', { method: 'POST', body: { fields }, ...opts })
}

function patchContact(opts: Opts, id: string, fields: Record<string, unknown>): Promise<RecordResponse> {
  return $fetch<RecordResponse>(`/api/records/entries/contacts/${id}`, { method: 'PATCH', body: { fields }, ...opts })
}

function getContact(opts: Opts, id: string): Promise<RecordResponse> {
  return $fetch<RecordResponse>(`/api/records/entries/contacts/${id}`, opts)
}

function addChannel(opts: Opts, recordId: string, value: string, channelTypeKey = 'email', fieldKey = 'contact_email'): Promise<ChannelsResponse> {
  return $fetch<ChannelsResponse>(`/api/crm/records/contacts/${recordId}/channels`, {
    method: 'POST',
    body: { channelTypeKey, fieldKey, value },
    ...opts
  })
}

async function fieldSettings(opts: Opts): Promise<Map<string, { single: boolean }>> {
  const res = await $fetch<{ fields: Array<{ key: string, single: boolean }> }>('/api/records/schema/types/contacts/fields', opts)
  return new Map(res.fields.map(f => [f.key, f]))
}

describe('a channel field limited to one address', () => {
  it('is reported by the schema endpoint once a host sets the option', async () => {
    const { org, auth } = await createCrmOrgWith(sql, ['admin'])
    const opts = withOrgHeader(auth, org.slug)

    expect((await fieldSettings(opts)).get('contact_email')!.single).toBe(false)

    await limitEmailToOne(true)
    const fields = await fieldSettings(opts)
    expect(fields.get('contact_email')!.single).toBe(true)
    expect(fields.get('contact_phone')!.single).toBe(false)
  })

  it('refuses a second address on the channels route and still corrects the first', async () => {
    await limitEmailToOne(true)
    const { org, auth } = await createCrmOrgWith(sql, ['admin'])
    const opts = withOrgHeader(auth, org.slug)
    const rec = await createContact(opts, { name: 'test-crm One Address' })
    const first = email('first')

    const added = await addChannel(opts, rec.id, first)
    expect(added.entries.map(e => e.value)).toEqual([first])

    const refused = await addChannel(opts, rec.id, email('second')).catch(e => e)
    expect(refused.statusCode).toBe(409)
    expect(refused.data.data).toMatchObject({ code: 'single_channel' })
    expect(String(refused.data.statusMessage)).toContain('one address')

    // The address it already holds is not a second one.
    const again = await addChannel(opts, rec.id, first.toUpperCase())
    expect(again.entries).toHaveLength(1)

    const corrected = email('corrected')
    const patched = await $fetch<ChannelsResponse>(`/api/crm/records/contacts/${rec.id}/channels/${added.entries[0]!.linkId}`, {
      method: 'PATCH',
      body: { value: corrected },
      ...opts
    })
    expect(patched.entries.map(e => e.value)).toEqual([corrected])

    // The phone field carries no limit.
    await addChannel(opts, rec.id, '+1 555 010 1001', 'phone', 'contact_phone')
    const phones = await addChannel(opts, rec.id, '+1 555 010 1002', 'phone', 'contact_phone')
    expect(phones.entries).toHaveLength(2)

    const links = await sql`
      SELECT id FROM crm_contact_channels WHERE record_id = ${rec.id} AND field_key = 'contact_email'
    `
    expect(links).toHaveLength(1)
  })

  it('refuses a record created with two addresses', async () => {
    await limitEmailToOne(true)
    const { org, auth } = await createCrmOrgWith(sql, ['admin'])
    const opts = withOrgHeader(auth, org.slug)
    const name = `test-crm Two At Once ${randomUUID().slice(0, 8)}`

    const refused = await createContact(opts, { name, contact_email: [email('a'), email('b')] }).catch(e => e)
    expect(refused.statusCode).toBe(409)
    const rows = await sql`SELECT id FROM records_entries WHERE org_id = ${org.id} AND name = ${name}`
    expect(rows).toHaveLength(0)

    const only = email('only')
    const created = await createContact(opts, { name, contact_email: [only] })
    expect(created.fields.contact_email.map(e => e.value)).toEqual([only])
  })

  it('refuses a patch that adds a second address and accepts one that replaces it', async () => {
    await limitEmailToOne(true)
    const { org, auth } = await createCrmOrgWith(sql, ['admin'])
    const opts = withOrgHeader(auth, org.slug)
    const first = email('first')
    const rec = await createContact(opts, { name: 'test-crm Patched', contact_email: [first] })

    const refused = await patchContact(opts, rec.id, { contact_email: { values: [{ value: email('second') }] } }).catch(e => e)
    expect(refused.statusCode).toBe(409)
    const both = await patchContact(opts, rec.id, { contact_email: [first, email('third')] }).catch(e => e)
    expect(both.statusCode).toBe(409)
    expect((await getContact(opts, rec.id)).fields.contact_email.map(e => e.value)).toEqual([first])

    const replacement = email('replacement')
    const replaced = await patchContact(opts, rec.id, { contact_email: [replacement] })
    expect(replaced.fields.contact_email.map(e => e.value)).toEqual([replacement])

    // Adding the new address and removing the old one in the same patch, in either order.
    const swapped = email('swapped')
    const swap = await patchContact(opts, rec.id, {
      contact_email: { values: [{ value: swapped }, { value: replacement, delete: true }] }
    })
    expect(swap.fields.contact_email.map(e => e.value)).toEqual([swapped])
  })

  it('refuses a second address through the MCP tools', async () => {
    await limitEmailToOne(true)
    const { org, user, auth } = await createCrmOrgWith(sql, ['admin'])
    const opts = withOrgHeader(auth, org.slug)
    const first = email('first')
    const rec = await createContact(opts, { name: 'test-crm Agent', contact_email: [first] })
    const { token } = await issueMcpBearer(sql, user.id, ['records.read', 'records.write'])
    const base = { org: org.slug, type: 'contacts', id: rec.id }

    const linked = await callMcpTool(token, 'crm_link_channel', { ...base, value: email('second') })
    expect(linked.isError).toBe(true)
    expect(linked.content[0]!.text).toContain('one address')

    const updated = await callMcpTool(token, 'records_update', {
      ...base, fields: { contact_email: { values: [{ value: email('third') }] } }
    })
    expect(updated.isError).toBe(true)

    const addresses = await callMcpTool(token, 'crm_get_addresses', base)
    const channels = addresses.structuredContent!.channels as Array<{ field: string, value: string }>
    expect(channels.filter(c => c.field === 'contact_email').map(c => c.value)).toEqual([first])

    const types = await callMcpTool(token, 'records_list_types', { org: org.slug })
    const contacts = (types.structuredContent!.types as Array<{ key: string, fields: Array<{ key: string, single?: boolean }> }>)
      .find(t => t.key === 'contacts')!
    expect(contacts.fields.find(f => f.key === 'contact_email')!.single).toBe(true)
    expect(contacts.fields.find(f => f.key === 'contact_phone')!.single).toBeUndefined()
  })
})

describe('a channel field without the option', () => {
  it('takes any number of addresses', async () => {
    const { org, auth } = await createCrmOrgWith(sql, ['admin'])
    const opts = withOrgHeader(auth, org.slug)
    const rec = await createContact(opts, { name: 'test-crm Many', contact_email: [email('a'), email('b')] })
    expect(rec.fields.contact_email).toHaveLength(2)

    const added = await addChannel(opts, rec.id, email('c'))
    expect(added.entries).toHaveLength(3)
  })
})
