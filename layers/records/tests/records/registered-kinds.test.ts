// Field kinds other layers register, through the dev layer's money kind
// ({ amount, currency }, compared by amount), and a field whose kind's layer
// isn't loaded.
import { describe, it, expect, afterEach } from 'vitest'
import { $fetch } from '@nuxt/test-utils/e2e'
import {
  getHostAdminDb,
  cleanupRecordsTestData,
  createRecordsOrgWith,
  withOrgHeader,
  issueMcpBearer,
  callMcpTool,
  type McpToolResult
} from '../helpers'

const sql = getHostAdminDb()
afterEach(async () => {
  await cleanupRecordsTestData(sql)
})

type Opts = ReturnType<typeof withOrgHeader>

const TYPE = 'test_invoices'

interface RecordDetail {
  id: string
  fields: Record<string, unknown>
}

async function create(opts: Opts, fields: Record<string, unknown>): Promise<RecordDetail> {
  return await $fetch<RecordDetail>(`/api/records/entries/${TYPE}`, { method: 'POST', body: { fields }, ...opts })
}

async function patch(opts: Opts, id: string, fields: Record<string, unknown>): Promise<RecordDetail> {
  return await $fetch<RecordDetail>(`/api/records/entries/${TYPE}/${id}`, { method: 'PATCH', body: { fields }, ...opts })
}

async function names(opts: Opts, query: Record<string, string>): Promise<string[]> {
  const res = await $fetch<{ items: Array<{ name: string }> }>(`/api/records/entries/${TYPE}?${new URLSearchParams(query)}`, opts)
  return res.items.map(i => i.name)
}

async function addField(opts: Opts, body: Record<string, unknown>) {
  return await $fetch<{ field: Record<string, unknown> }>(`/api/records/schema/types/${TYPE}/fields`, { method: 'POST', body, ...opts })
}

function where(field: string, op: string, value?: unknown): string {
  return JSON.stringify({ match: 'all', rules: [{ field, op, ...(value === undefined ? {} : { value }) }] })
}

async function setup() {
  const { org, auth, user } = await createRecordsOrgWith(sql, ['admin'])
  const admin = withOrgHeader(auth, org.slug)
  await $fetch('/api/records/schema/types', {
    method: 'POST',
    body: { typeKey: TYPE, label: 'Invoices', labelSingular: 'Invoice' },
    ...admin
  })
  return { org, admin, user }
}

function data(res: McpToolResult): Record<string, unknown> {
  expect(res.isError, res.content.map(c => c.text).join('\n')).toBeFalsy()
  return res.structuredContent!
}

describe('a registered field kind', () => {
  it('is added in the schema builder and validates values on create and update', async () => {
    const { admin } = await setup()
    const { field } = await addField(admin, { fieldKey: 'total', kind: 'dev.money', label: 'Total' })
    expect(field).toMatchObject({ key: 'total', kind: 'dev.money', custom: true })

    const rec = await create(admin, { name: 'test-records Inv 1', total: { amount: 12.5, currency: 'USD' } })
    expect(rec.fields.total).toEqual({ amount: 12.5, currency: 'USD' })

    for (const bad of [{ amount: '12', currency: 'USD' }, { amount: 1, currency: 'usd' }, { amount: 1, currency: 'USD', extra: true }, 12]) {
      const err = await patch(admin, rec.id, { total: bad }).catch(e => e)
      expect(err.statusCode, JSON.stringify(bad)).toBe(400)
    }
    const updated = await patch(admin, rec.id, { total: { amount: 40, currency: 'EUR' } })
    expect(updated.fields.total).toEqual({ amount: 40, currency: 'EUR' })
    const cleared = await patch(admin, rec.id, { total: null })
    expect(cleared.fields.total ?? null).toBeNull()
  })

  it('takes the settings its layer checks and holds values to them', async () => {
    const { admin } = await setup()
    const refused = await addField(admin, { fieldKey: 'fee', kind: 'dev.money', label: 'Fee', settings: { currencies: ['dollars'] } }).catch(e => e)
    expect(refused.statusCode).toBe(400)
    const other = await addField(admin, { fieldKey: 'note', kind: 'text', label: 'Note', settings: { currencies: ['USD'] } }).catch(e => e)
    expect(other.statusCode).toBe(400)

    const { field } = await addField(admin, { fieldKey: 'fee', kind: 'dev.money', label: 'Fee', settings: { currencies: ['USD', 'EUR'] } })
    expect(field.settings).toEqual({ currencies: ['USD', 'EUR'] })
    const err = await create(admin, { name: 'test-records Inv', fee: { amount: 5, currency: 'GBP' } }).catch(e => e)
    expect(err.statusCode).toBe(400)
    expect((await create(admin, { name: 'test-records Inv', fee: { amount: 5, currency: 'EUR' } })).fields.fee).toEqual({ amount: 5, currency: 'EUR' })
  })

  it('sorts lists by amount and filters with eq, lt, gt, between and empty', async () => {
    const { admin } = await setup()
    await addField(admin, { fieldKey: 'total', kind: 'dev.money', label: 'Total' })
    await create(admin, { name: 'test-records Nine', total: { amount: 9, currency: 'USD' } })
    await create(admin, { name: 'test-records Hundred', total: { amount: 100, currency: 'USD' } })
    await create(admin, { name: 'test-records Twenty', total: { amount: 20.5, currency: 'EUR' } })
    await create(admin, { name: 'test-records None' })

    // Numeric, not text: 9 < 20.5 < 100.
    const sorted = await names(admin, { sort: 'total', dir: 'asc' })
    expect(sorted.slice(0, 3)).toEqual(['test-records Nine', 'test-records Twenty', 'test-records Hundred'])

    expect(await names(admin, { where: where('total', 'gt', 10), sort: 'total', dir: 'asc' })).toEqual(['test-records Twenty', 'test-records Hundred'])
    expect(await names(admin, { where: where('total', 'lt', 50), sort: 'total', dir: 'asc' })).toEqual(['test-records Nine', 'test-records Twenty'])
    expect(await names(admin, { where: where('total', 'between', [10, 30]) })).toEqual(['test-records Twenty'])
    expect(await names(admin, { where: where('total', 'eq', 9) })).toEqual(['test-records Nine'])
    expect(await names(admin, { where: where('total', 'empty') })).toEqual(['test-records None'])
    expect((await names(admin, { where: where('total', 'not_empty') })).sort()).toEqual(['test-records Hundred', 'test-records Nine', 'test-records Twenty'])

    const err = await names(admin, { where: where('total', 'contains', '9') }).catch(e => e)
    expect(err.statusCode).toBe(400)
    expect(await names(admin, { filters: JSON.stringify({ total: null }) })).toEqual(['test-records None'])
  })

  it('logs no change when the same value is saved with its keys in another order', async () => {
    const { admin } = await setup()
    await addField(admin, { fieldKey: 'total', kind: 'dev.money', label: 'Total' })
    const rec = await create(admin, { name: 'test-records Same', total: { amount: 5, currency: 'USD' } })
    await patch(admin, rec.id, { total: { currency: 'USD', amount: 5 } })
    const rows = await sql`SELECT 1 FROM records_activity WHERE record_id = ${rec.id} AND action = 'field_changed'`
    expect(rows).toHaveLength(0)
  })

  it('is offered to the schema builder by the server, and takes empty settings as none', async () => {
    const { admin } = await setup()
    const { kinds } = await $fetch<{ kinds: string[] }>('/api/records/schema/field-kinds', admin)
    expect(kinds).toEqual(expect.arrayContaining(['text', 'dev.money']))
    const { field } = await addField(admin, { fieldKey: 'total', kind: 'dev.money', label: 'Total', settings: {} })
    expect(field.settings).toBeNull()
  })

  it('is described to agents, added by records_add_field and validated by records_create and records_update', async () => {
    const { org, user } = await setup()
    const { token } = await issueMcpBearer(sql, user.id, ['records.read', 'records.write', 'records.schema.manage'])

    data(await callMcpTool(token, 'records_add_field', { org: org.slug, type: TYPE, field: { key: 'total', label: 'Total', kind: 'dev.money' } }))
    const listed = data(await callMcpTool(token, 'records_list_types', { org: org.slug }))
    expect(listed.kinds).toContain('dev.money')
    const type = (listed.types as Array<{ key: string, fields: Array<Record<string, unknown>> }>).find(t => t.key === TYPE)!
    const total = type.fields.find(f => f.key === 'total')!
    expect(total.kind).toBe('dev.money')
    expect(total.valueSchema).toMatchObject({ type: 'object', required: expect.arrayContaining(['amount', 'currency']) })

    const bad = await callMcpTool(token, 'records_create', { org: org.slug, type: TYPE, fields: { name: 'test-records MCP', total: { amount: 'lots' } } })
    expect(bad.isError).toBe(true)
    const made = data(await callMcpTool(token, 'records_create', { org: org.slug, type: TYPE, fields: { name: 'test-records MCP', total: { amount: 3, currency: 'USD' } } }))
    const id = (made.record as { id: string }).id
    const badUpdate = await callMcpTool(token, 'records_update', { org: org.slug, type: TYPE, id, fields: { total: { amount: 3, currency: 'dollars' } } })
    expect(badUpdate.isError).toBe(true)
    data(await callMcpTool(token, 'records_update', { org: org.slug, type: TYPE, id, fields: { total: { amount: 4, currency: 'USD' } } }))
  })
})

describe('searching a registered kind', () => {
  async function setSearchable(opts: Opts, field: string, searchable: boolean | null) {
    return await $fetch<{ field: Record<string, unknown> }>(`/api/records/schema/types/${TYPE}/fields/${field}`, {
      method: 'PATCH',
      body: { searchable },
      ...opts
    })
  }

  it('matches the part of the value its search path names, once the field is made searchable', async () => {
    const { org, admin } = await setup()
    const { field } = await addField(admin, { fieldKey: 'total', kind: 'dev.money', label: 'Total' })
    expect(field.searchable).toBe(false)
    await create(admin, { name: 'test-records Paris', total: { amount: 40, currency: 'EUR' } })
    await create(admin, { name: 'test-records Boston', total: { amount: 12, currency: 'USD' } })
    expect(await names(admin, { q: 'EUR' })).toEqual([])

    expect((await setSearchable(admin, 'total', true)).field.searchable).toBe(true)
    const [row] = await sql`
      SELECT searchable_override FROM records_fields WHERE org_id = ${org.id} AND type_key = ${TYPE} AND field_key = 'total'
    `
    expect(row!.searchable_override).toBe(true)
    expect(await names(admin, { q: 'eur' })).toEqual(['test-records Paris'])
    // Only the currency is searched, never the stored JSON.
    expect(await names(admin, { q: 'amount' })).toEqual([])
    expect(await names(admin, { q: '40' })).toEqual([])
  })

  it('is marked searchable for agents and found by records_search', async () => {
    const { org, admin, user } = await setup()
    await addField(admin, { fieldKey: 'total', kind: 'dev.money', label: 'Total', searchable: true })
    await create(admin, { name: 'test-records Paris', total: { amount: 40, currency: 'EUR' } })
    const { token } = await issueMcpBearer(sql, user.id, ['records.read'])
    const types = data(await callMcpTool(token, 'records_list_types', { org: org.slug }))
    const fields = (types.types as Array<{ key: string, fields: Array<{ key: string, searchable?: boolean }> }>).find(t => t.key === TYPE)!.fields
    expect(fields.find(f => f.key === 'total')?.searchable).toBe(true)
    const found = data(await callMcpTool(token, 'records_search', { org: org.slug, type: TYPE, query: 'EUR' }))
    expect((found.records as Array<{ name: string }>).map(r => r.name)).toEqual(['test-records Paris'])
  })
})

describe('a field whose kind\'s layer isn\'t loaded', () => {
  // A custom field row of a registered-looking kind no layer provides, with a stored value.
  async function setupGone() {
    const ctx = await setup()
    await sql`
      INSERT INTO records_fields (org_id, type_key, field_key, kind, label_override, config)
      VALUES (${ctx.org.id}, ${TYPE}, 'rating', 'gone.stars', 'Rating', '{}'::jsonb)
    `
    const rec = await create(ctx.admin, { name: 'test-records Kept' })
    await sql`UPDATE records_entries SET data = data || '{"rating": {"stars": 4}}'::jsonb WHERE id = ${rec.id}`
    return { ...ctx, rec }
  }

  it('still lists, and its value reads as stored', async () => {
    const { admin, rec } = await setupGone()
    const fields = (await $fetch<{ fields: Array<{ key: string, kind: string }> }>(`/api/records/schema/types/${TYPE}/fields`, admin)).fields
    expect(fields.find(f => f.key === 'rating')).toMatchObject({ kind: 'gone.stars' })
    const read = await $fetch<RecordDetail>(`/api/records/entries/${TYPE}/${rec.id}`, admin)
    expect(read.fields.rating).toEqual({ stars: 4 })
  })

  it('refuses writes, clears, filters and sorts with a 400 naming the kind, and never touches the value', async () => {
    const { admin, rec } = await setupGone()
    for (const value of [{ stars: 5 }, null]) {
      const err = await patch(admin, rec.id, { rating: value }).catch(e => e)
      expect(err.statusCode).toBe(400)
      expect(err.data?.statusMessage ?? err.statusMessage).toContain('gone.stars')
    }
    const queries: Record<string, string>[] = [{ sort: 'rating' }, { where: where('rating', 'not_empty') }, { filters: JSON.stringify({ rating: 4 }) }]
    for (const query of queries) {
      const err = await names(admin, query).catch(e => e)
      expect(err.statusCode, JSON.stringify(query)).toBe(400)
      expect(err.data?.statusMessage ?? err.statusMessage).toContain('gone.stars')
    }
    const [row] = await sql<Array<{ data: Record<string, unknown> }>>`SELECT data FROM records_entries WHERE id = ${rec.id}`
    expect(row!.data.rating).toEqual({ stars: 4 })
  })

  it('can\'t be made searchable, and search skips it', async () => {
    const { admin } = await setupGone()
    const err = await $fetch(`/api/records/schema/types/${TYPE}/fields/rating`, { method: 'PATCH', body: { searchable: true }, ...admin }).catch(e => e)
    expect(err.statusCode).toBe(400)
    expect(await names(admin, { q: 'Kept' })).toEqual(['test-records Kept'])
    expect(await names(admin, { q: 'stars' })).toEqual([])
  })

  it('doesn\'t stop records being created when it\'s required', async () => {
    const { admin, org } = await setupGone()
    await sql`UPDATE records_fields SET required_override = true WHERE org_id = ${org.id} AND field_key = 'rating'`
    const rec = await create(admin, { name: 'test-records New' })
    expect(rec.fields.rating ?? null).toBeNull()
  })

  it('copies its stored value when a record is duplicated', async () => {
    const { admin, rec } = await setupGone()
    const view = await $fetch<{ id: string }>('/api/views', {
      method: 'POST',
      body: { name: 'test-records Invoices', recordTypeKey: TYPE, tab: { layout: 'kanban', definition: { groupField: 'status' } } },
      ...admin
    })
    const { id } = await $fetch<{ id: string }>(`/api/views/${view.id}/cards/${rec.id}/duplicate`, { method: 'POST', ...admin })
    const copy = await $fetch<RecordDetail>(`/api/records/entries/${TYPE}/${id}`, admin)
    expect(copy.fields.rating).toEqual({ stars: 4 })
  })

  it('leaves a saved view filter on it out instead of failing the view', async () => {
    const { admin, org } = await setup()
    await addField(admin, { fieldKey: 'total', kind: 'dev.money', label: 'Total' })
    await create(admin, { name: 'test-records Small', total: { amount: 1, currency: 'USD' } })
    await create(admin, { name: 'test-records Big', total: { amount: 100, currency: 'USD' } })
    const view = await $fetch<{ id: string }>('/api/views', {
      method: 'POST',
      body: {
        name: 'test-records Big ones',
        recordTypeKey: TYPE,
        tab: { layout: 'kanban', definition: { groupField: 'status', filter: { match: 'all', rules: [{ field: 'total', op: 'gt', value: 10 }] } } }
      },
      ...admin
    })
    const feed = async () => (await $fetch<{ items: Array<{ name: string }> }>(`/api/views/${view.id}/records`, admin)).items.map(i => i.name).sort()
    expect(await feed()).toEqual(['test-records Big'])

    await sql`UPDATE records_fields SET kind = 'gone.money' WHERE org_id = ${org.id} AND field_key = 'total'`
    expect(await feed()).toEqual(['test-records Big', 'test-records Small'])
  })
})
