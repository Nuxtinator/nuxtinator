// The records feed's filter layering: the view's base filter applies on
// every tab, each tab's own filter narrows it, a text search narrows for this
// request only, the grouping-field-missing marker fires when a tab points at a
// deleted field, and rows carry only what the tab shows.
import { describe, it, expect, afterEach } from 'vitest'
import { $fetch, url as nuxtUrl } from '@nuxt/test-utils/e2e'
import {
  getHostAdminDb,
  cleanupViewsTestData,
  createViewsOrgWith,
  withOrgHeader,
  issueMcpBearer,
  callMcpTool
} from '../helpers'

const sql = getHostAdminDb()
afterEach(async () => { await cleanupViewsTestData(sql) })

type Opts = ReturnType<typeof withOrgHeader>

interface Feed {
  items: Array<{ id: string, name: string }>
  total: number
  groupFieldMissing: boolean
}

async function createContact(opts: Opts, fields: Record<string, unknown>): Promise<{ id: string }> {
  return await $fetch<{ id: string }>('/api/records/entries/contacts', {
    method: 'POST',
    body: { fields },
    ...opts
  })
}

async function createTask(opts: Opts, fields: Record<string, unknown>): Promise<{ id: string }> {
  return await $fetch<{ id: string }>('/api/records/entries/task', { method: 'POST', body: { fields }, ...opts })
}

describe('records feed', () => {
  it('leaves out long text the tab doesn\'t show, and the names behind a progress count', async () => {
    const { org, auth } = await createViewsOrgWith(sql, ['member'])
    const opts = withOrgHeader(auth, org.slug)
    const parent = await createTask(opts, { name: 'test-views Parent', description: 'A long story', due_date: '2099-01-01' })
    await createTask(opts, { name: 'test-views Child', parent: [parent.id] })
    type Item = { id: string, data: Record<string, unknown>, fields?: Record<string, unknown>, progress?: Record<string, unknown> }
    const card = async (definition: Record<string, unknown>, layout = 'kanban') => {
      const view = await $fetch<{ id: string }>('/api/views', {
        method: 'POST',
        body: { name: 'test-views text', recordTypeKey: 'task', tab: { layout, definition } },
        ...opts
      })
      const feed = await $fetch<{ items: Item[] }>(`/api/views/${view.id}/records`, opts)
      return feed.items.find(i => i.id === parent.id)!
    }

    const counted = await card({ groupField: 'status', cardFields: ['subtasks'], cardConnections: { subtasks: 'progress' } })
    expect(counted.data).not.toHaveProperty('description')
    expect(counted.data.due_date).toBe('2099-01-01')
    expect(counted.progress).toEqual({ subtasks: { total: 1, done: 0 } })
    expect(counted.fields ?? {}).not.toHaveProperty('subtasks')

    const settable = await card({ groupField: 'status', cardFields: ['description', 'subtasks'], cardConnections: { subtasks: 'progress' }, cardShowEmpty: ['subtasks'] })
    expect(settable.data.description).toBeTruthy()
    expect(settable.fields!.subtasks).toHaveLength(1)

    const row = await card({ cardFields: ['subtasks'], cardConnections: { subtasks: 'progress' } }, 'table')
    expect(row.fields!.subtasks).toMatchObject([{ name: 'test-views Child' }])
  })

  it('opening a view without knowing its tab gives a list\'s first page', async () => {
    const { org, auth, user } = await createViewsOrgWith(sql, ['member'])
    const opts = withOrgHeader(auth, org.slug)
    await sql`
      INSERT INTO records_entries (record_type, name, status, created_by, org_id)
      SELECT 'task', 'test-views row ' || g, 'open', ${user.id}, ${org.id} FROM generate_series(1, 101) g
    `
    const view = await $fetch<{ id: string, tabs: Array<{ id: string }> }>('/api/views', {
      method: 'POST',
      body: { name: 'test-views opening', recordTypeKey: 'task', tab: { layout: 'list' } },
      ...opts
    })
    const res = await $fetch<Feed & { tabId: string, truncated: boolean }>(`/api/views/${view.id}/records?opening=1`, opts)
    expect(res).toMatchObject({ tabId: view.tabs[0]!.id, total: 101, truncated: true })
    expect(res.items).toHaveLength(100)
  })

  it('a tab narrows its view\'s filter; tabs of one view show different slices', async () => {
    const { org, auth } = await createViewsOrgWith(sql, ['admin'])
    const opts = withOrgHeader(auth, org.slug)
    const active = await createContact(opts, { name: 'test-views Active EN', status: 'active', languages: ['en'] })
    const activeFr = await createContact(opts, { name: 'test-views Active FR', status: 'active', languages: ['fr'] })
    await createContact(opts, { name: 'test-views Paused', status: 'paused', languages: ['en'] })

    const view = await $fetch<{ id: string, tabs: Array<{ id: string }> }>('/api/views', {
      method: 'POST',
      body: {
        name: 'test-views filtered',
        recordTypeKey: 'contacts',
        definition: { filter: { match: 'all', rules: [{ field: 'status', op: 'is', value: 'active' }] } },
        tab: { layout: 'kanban', definition: { groupField: 'languages' } }
      },
      ...opts
    })
    const french = await $fetch<{ id: string }>(`/api/views/${view.id}/tabs`, {
      method: 'POST',
      body: {
        name: 'French',
        layout: 'list',
        definition: { filter: { match: 'all', rules: [{ field: 'languages', op: 'any_of', value: ['fr'] }] } }
      },
      ...opts
    })

    // The base filter alone: both active records, the paused one never shows.
    let res = await $fetch<Feed>(`/api/views/${view.id}/records`, opts)
    expect(res.items.map(i => i.id).sort()).toEqual([active.id, activeFr.id].sort())

    // The second tab narrows the base filter, never widens it.
    res = await $fetch<Feed>(`/api/views/${view.id}/records?tab=${french.id}`, opts)
    expect(res.items.map(i => i.id)).toEqual([activeFr.id])

    // A search narrows for this request without touching either filter.
    res = await $fetch<Feed>(`/api/views/${view.id}/records?tab=${view.tabs[0]!.id}&q=EN`, opts)
    expect(res.items.map(i => i.id)).toEqual([active.id])

    // A tab of another view is not this view's tab.
    const other = await $fetch<{ tabs: Array<{ id: string }> }>('/api/views', {
      method: 'POST',
      body: { name: 'test-views other', recordTypeKey: 'contacts', tab: { layout: 'table' } },
      ...opts
    })
    await expect($fetch(`/api/views/${view.id}/records?tab=${other.tabs[0]!.id}`, opts))
      .rejects.toMatchObject({ statusCode: 404 })
  })

  it('flags a deleted grouping field instead of erroring', async () => {
    const { org, auth } = await createViewsOrgWith(sql, ['admin'])
    const opts = withOrgHeader(auth, org.slug)

    // A custom field on a custom type, grouped on, then deleted.
    await $fetch('/api/records/schema/types', {
      method: 'POST',
      body: { typeKey: 'test_views_deals', label: 'Test Deals', labelSingular: 'Test Deal' },
      ...opts
    })
    await $fetch('/api/records/schema/types/test_views_deals/fields', {
      method: 'POST',
      body: {
        fieldKey: 'stage',
        kind: 'key_select',
        label: 'Stage',
        options: { open: { label: 'Open' }, won: { label: 'Won' } }
      },
      ...opts
    })

    const view = await $fetch<{ id: string }>('/api/views', {
      method: 'POST',
      body: {
        name: 'test-views deals board',
        recordTypeKey: 'test_views_deals',
        tab: { layout: 'kanban', definition: { groupField: 'stage' } }
      },
      ...opts
    })

    await $fetch('/api/records/schema/types/test_views_deals/fields/stage', { method: 'DELETE', ...opts })

    const res = await $fetch<Feed>(`/api/views/${view.id}/records`, opts)
    expect(res.groupFieldMissing).toBe(true)
    expect(res.items).toEqual([])
  })

  it('a connected app needs records.read to read a view\'s records', async () => {
    const { org, auth, user } = await createViewsOrgWith(sql, ['admin'])
    const opts = withOrgHeader(auth, org.slug)
    await createContact(opts, { name: 'test-views Scoped read', status: 'active' })
    const view = await $fetch<{ id: string }>('/api/views', {
      method: 'POST',
      body: { name: 'test-views scoped', recordTypeKey: 'contacts', tab: { layout: 'kanban', definition: { groupField: 'status' } } },
      ...opts
    })
    const feed = (token: string) => fetch(nuxtUrl(`/api/views/${view.id}/records`), {
      headers: { 'authorization': `Bearer ${token}`, 'x-active-org': org.slug }
    })

    const viewsOnly = await issueMcpBearer(sql, user.id, ['views.use'])
    expect((await feed(viewsOnly.token)).status).toBe(403)
    expect((await callMcpTool(viewsOnly.token, 'views_get_board', { org: org.slug, view: view.id })).isError).toBe(true)

    const reader = await issueMcpBearer(sql, user.id, ['views.use', 'records.read'])
    const ok = await feed(reader.token)
    expect(ok.status).toBe(200)
    expect(((await ok.json()) as Feed).items.map(i => i.name)).toContain('test-views Scoped read')
    expect((await callMcpTool(reader.token, 'views_get_board', { org: org.slug, view: view.id })).isError).toBeFalsy()
  })
})
