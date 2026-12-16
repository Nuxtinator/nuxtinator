// Self-service people fields: anyone who can see a record adds or removes
// themselves, over HTTP and MCP, without edit access; every other write still
// needs it.
import { describe, it, expect, afterEach } from 'vitest'
import { $fetch } from '@nuxt/test-utils/e2e'
import { randomUUID } from 'node:crypto'
import {
  getHostAdminDb,
  cleanupRecordsTestData,
  createRecordsOrgWith,
  addRecordsMember,
  withOrgHeader,
  issueMcpBearer,
  callMcpTool
} from '../helpers'

const sql = getHostAdminDb()
afterEach(async () => { await cleanupRecordsTestData(sql) })

type Opts = ReturnType<typeof withOrgHeader>

interface RecordDetail {
  id: string
  fields: Record<string, unknown>
  capabilities: { canEdit: boolean }
}

async function denyMemberUpdates(orgId: string): Promise<void> {
  const config = JSON.stringify({ roleGrants: { member: { update: false } } })
  await sql`
    INSERT INTO records_types (id, type_key, config, is_custom, org_id)
    VALUES (${randomUUID()}, 'item', ${config}::text::jsonb, false, ${orgId})
  `
}

async function addField(opts: Opts, body: Record<string, unknown>): Promise<void> {
  await $fetch('/api/records/schema/types/item/fields', { method: 'POST', body, ...opts })
}

async function patch(opts: Opts, id: string, fields: Record<string, unknown>): Promise<RecordDetail> {
  return await $fetch<RecordDetail>(`/api/records/entries/item/${id}`, { method: 'PATCH', body: { fields }, ...opts })
}

async function status(run: Promise<unknown>): Promise<number> {
  try {
    await run
    return 200
  } catch (err) {
    return (err as { statusCode?: number }).statusCode ?? 0
  }
}

// An item shared at view level with a member who can't edit items, on a type
// with a self-service "Volunteers" field and a plain "Helpers" one.
async function setup() {
  const { org, auth } = await createRecordsOrgWith(sql)
  const owner = withOrgHeader(auth, org.slug)
  await denyMemberUpdates(org.id)
  await addField(owner, { fieldKey: 'volunteers', kind: 'user_select', label: 'Volunteers', selfService: true })
  await addField(owner, { fieldKey: 'helpers', kind: 'user_select', label: 'Helpers' })
  const sam = await addRecordsMember(sql, org.id)
  const kim = await addRecordsMember(sql, org.id)
  const item = await $fetch<RecordDetail>('/api/records/entries/item', {
    method: 'POST',
    body: { fields: { name: 'test-records Bake sale' } },
    ...owner
  })
  await $fetch(`/api/records/entries/item/${item.id}/shares`, { method: 'POST', body: { userId: sam.user.id }, ...owner })
  return { org, owner, item, sam, samOpts: withOrgHeader(sam.auth, org.slug), kim }
}

describe('self-service people fields', () => {
  it('the field says it is self-service and grants no access', async () => {
    const { owner } = await setup()
    const res = await $fetch<{ fields: Array<{ key: string, selfService: boolean, grantsAccess: boolean }> }>('/api/records/schema/types/item/fields', owner)
    const volunteers = res.fields.find(f => f.key === 'volunteers')
    const helpers = res.fields.find(f => f.key === 'helpers')
    expect(volunteers).toMatchObject({ selfService: true, grantsAccess: false })
    expect(helpers).toMatchObject({ selfService: false, grantsAccess: true })
  })

  it('adding yourself doesn\'t keep the record once your share ends', async () => {
    const { owner, item, sam, samOpts } = await setup()
    await patch(samOpts, item.id, { volunteers: { values: [{ value: sam.user.id }] } })
    await $fetch(`/api/records/entries/item/${item.id}/shares/${sam.user.id}`, { method: 'DELETE', ...owner })
    expect(await status($fetch(`/api/records/entries/item/${item.id}`, samOpts))).toBe(404)
  })

  it('refuses adding yourself to a hidden field', async () => {
    const { owner, item, sam, samOpts } = await setup()
    await $fetch('/api/records/schema/types/item/fields/volunteers', { method: 'PATCH', body: { hidden: true }, ...owner })
    expect(await status(patch(samOpts, item.id, { volunteers: { values: [{ value: sam.user.id }] } }))).toBe(403)
  })

  it('someone who can only view adds and removes themselves', async () => {
    const { item, sam, samOpts } = await setup()
    expect(await status(patch(samOpts, item.id, { name: 'test-records Renamed' }))).toBe(403)

    const added = await patch(samOpts, item.id, { volunteers: { values: [{ value: sam.user.id }] } })
    expect(added.fields.volunteers).toEqual([sam.user.id])
    expect(added.capabilities.canEdit).toBe(false)

    const removed = await patch(samOpts, item.id, { volunteers: { values: [{ value: sam.user.id, delete: true }] } })
    expect(removed.fields.volunteers).toEqual([])
  })

  it('refuses anything beyond adding or removing the caller', async () => {
    const { item, sam, samOpts, kim } = await setup()
    const refused = [
      { volunteers: { values: [{ value: kim.user.id }] } },
      { volunteers: [sam.user.id] },
      { volunteers: { values: [{ value: sam.user.id }], force_values: true } },
      { volunteers: { values: [{ value: sam.user.id }] }, name: 'test-records Renamed' },
      { helpers: { values: [{ value: sam.user.id }] } }
    ]
    for (const fields of refused) {
      expect(await status(patch(samOpts, item.id, fields))).toBe(403)
    }
  })

  it('leaves the others on the field alone', async () => {
    const { owner, item, sam, samOpts, kim } = await setup()
    await patch(owner, item.id, { volunteers: [kim.user.id] })
    const res = await patch(samOpts, item.id, { volunteers: { values: [{ value: sam.user.id }] } })
    expect(res.fields.volunteers).toEqual(expect.arrayContaining([kim.user.id, sam.user.id]))
  })

  it('needs the record to be visible', async () => {
    const { org, item, kim } = await setup()
    const kimOpts = withOrgHeader(kim.auth, org.slug)
    expect(await status(patch(kimOpts, item.id, { volunteers: { values: [{ value: kim.user.id }] } }))).toBe(404)
  })

  it('works over MCP too', async () => {
    const { org, item, sam } = await setup()
    const { token } = await issueMcpBearer(sql, sam.user.id, ['records.read', 'records.write'])
    const res = await callMcpTool(token, 'records_update', {
      org: org.slug,
      type: 'item',
      id: item.id,
      fields: { volunteers: { values: [{ value: sam.user.id }] } }
    })
    expect(res.isError).toBeFalsy()
    const refused = await callMcpTool(token, 'records_update', {
      org: org.slug,
      type: 'item',
      id: item.id,
      fields: { name: 'test-records Renamed' }
    })
    expect(refused.isError).toBe(true)
  })

  it('only fields holding several people can be self-service', async () => {
    const { owner } = await setup()
    expect(await status(addField(owner, { fieldKey: 'cost', kind: 'number', label: 'Cost', selfService: true }))).toBe(400)
    expect(await status($fetch('/api/records/schema/types/item/fields/helpers', {
      method: 'PATCH',
      body: { selfService: true },
      ...owner
    }))).toBe(200)
  })
})
