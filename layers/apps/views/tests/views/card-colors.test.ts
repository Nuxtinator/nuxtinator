// Card color rules: a card takes the color of the first rule it matches, Me
// colors each person's own cards, the rules hold across layouts, and a
// card's board keeps its own rules alongside its sort.
import { describe, it, expect, afterEach } from 'vitest'
import { $fetch } from '@nuxt/test-utils/e2e'
import {
  getHostAdminDb,
  cleanupViewsTestData,
  createViewsOrgWith,
  createViewsRole,
  addViewsMember,
  withOrgHeader,
  issueMcpBearer,
  callMcpTool
} from '../helpers'

const sql = getHostAdminDb()
afterEach(async () => { await cleanupViewsTestData(sql) })

type Opts = ReturnType<typeof withOrgHeader>
interface Rule { color: string, filter: { match: 'all' | 'any', rules: unknown[] } }
interface Detail {
  id: string
  tabs: Array<{ id: string, layout: string, definition: { colors?: Rule[] }, recordColors?: Rule[] | null }>
}

const MINE: Rule = { color: 'green', filter: { match: 'all', rules: [{ field: 'assigned_to', op: 'any_of', value: ['@me'] }] } }
const URGENT: Rule = { color: 'red', filter: { match: 'all', rules: [{ field: 'name', op: 'contains', value: 'Urgent' }] } }

async function createBoard(opts: Opts, colors: Rule[]): Promise<Detail> {
  return await $fetch<Detail>('/api/views', {
    method: 'POST',
    body: {
      name: 'test-views colors',
      recordTypeKey: 'contacts',
      visibility: 'org',
      tab: { layout: 'kanban', definition: { groupField: 'status', colors } }
    },
    ...opts
  })
}

async function createContact(opts: Opts, fields: Record<string, unknown>): Promise<string> {
  const res = await $fetch<{ id: string }>('/api/records/entries/contacts', { method: 'POST', body: { fields, confirmShare: true }, ...opts })
  return res.id
}

async function colors(opts: Opts, viewId: string, tabId?: string): Promise<Record<string, string | null>> {
  const res = await $fetch<{ items: Array<{ name: string, color?: string }> }>(`/api/views/${viewId}/records`, { query: tabId ? { tab: tabId } : {}, ...opts })
  return Object.fromEntries(res.items.map(i => [i.name, i.color ?? null]))
}

async function feature(opts: Opts, tasks: string[]): Promise<string> {
  const card = await $fetch<{ id: string }>('/api/records/entries/task', { method: 'POST', body: { fields: { name: 'test-views Feature' } }, ...opts })
  for (const name of tasks) {
    await $fetch('/api/records/entries/task', { method: 'POST', body: { fields: { name, parent: [card.id] } }, ...opts })
  }
  return card.id
}

function setColors(opts: Opts, viewId: string, tabId: string, rules: Rule[] | null) {
  return $fetch<{ colors?: Rule[], sort?: unknown }>(`/api/views/${viewId}/tabs/${tabId}/record-colors`, { method: 'PUT', body: { colors: rules }, ...opts })
}

describe('card color rules', () => {
  it('colors each card by the first rule it matches, Me meaning whoever looks', async () => {
    const { org, user, auth } = await createViewsOrgWith(sql, ['admin'])
    const me = withOrgHeader(auth, org.slug)
    const ana = await addViewsMember(sql, org.id, ['admin'])
    const anaOpts = withOrgHeader(ana.auth, org.slug)
    await createContact(me, { name: 'test-views Urgent mine', assigned_to: [user.id] })
    await createContact(me, { name: 'test-views Urgent other', assigned_to: [ana.user.id] })
    await createContact(me, { name: 'test-views Plain' })
    const view = await createBoard(me, [MINE, URGENT])

    expect(await colors(me, view.id)).toEqual({
      'test-views Urgent mine': 'green',
      'test-views Urgent other': 'red',
      'test-views Plain': null
    })
    expect(await colors(anaOpts, view.id)).toEqual({
      'test-views Urgent mine': 'red',
      'test-views Urgent other': 'green',
      'test-views Plain': null
    })
  })

  it('keeps the rules across a layout switch and validates them', async () => {
    const { org, auth } = await createViewsOrgWith(sql, ['admin'])
    const me = withOrgHeader(auth, org.slug)
    await createContact(me, { name: 'test-views Urgent' })
    const view = await createBoard(me, [URGENT])
    const tab = view.tabs[0]!

    await $fetch(`/api/views/${view.id}/tabs/${tab.id}`, { method: 'PATCH', body: { layout: 'table' }, ...me })
    expect(await colors(me, view.id)).toEqual({ 'test-views Urgent': 'red' })

    const patch = (definition: Record<string, unknown>) =>
      $fetch(`/api/views/${view.id}/tabs/${tab.id}`, { method: 'PATCH', body: { definition }, ...me })
    expect((await patch({ colors: [{ ...URGENT, color: 'chartreuse' }] }).catch(e => e)).statusCode).toBe(400)
    expect((await patch({ colors: [{ color: 'red', filter: { match: 'all', rules: [] } }] }).catch(e => e)).statusCode).toBe(400)
    expect((await patch({ colors: [{ color: 'red', filter: { match: 'all', rules: [{ field: 'nope', op: 'empty' }] } }] }).catch(e => e)).statusCode).toBe(400)

    await patch({ colors: [] })
    const detail = await $fetch<Detail>(`/api/views/${view.id}`, me)
    expect(detail.tabs[0]!.definition.colors).toBeUndefined()
    expect(await colors(me, view.id)).toEqual({ 'test-views Urgent': null })
  })

  it('are set over MCP, and the board shows each card\'s color', async () => {
    const { org, auth, user } = await createViewsOrgWith(sql, ['admin'])
    const me = withOrgHeader(auth, org.slug)
    await createContact(me, { name: 'test-views Urgent' })
    await createContact(me, { name: 'test-views Plain' })
    const view = await createBoard(me, [])
    const { token } = await issueMcpBearer(sql, user.id, ['views.use', 'records.read'])

    const set = await callMcpTool(token, 'views_set_colors', { org: org.slug, view: view.id, tab: view.tabs[0]!.id, colors: [URGENT] })
    expect(set.isError).toBeFalsy()
    const board = await callMcpTool(token, 'views_get_board', { org: org.slug, view: view.id, tab: view.tabs[0]!.id })
    const cards = (board.structuredContent as { columns: Array<{ cards: Array<{ name: string, color?: string }> }> }).columns.flatMap(c => c.cards)
    expect(Object.fromEntries(cards.map(c => [c.name, c.color ?? null]))).toEqual({ 'test-views Urgent': 'red', 'test-views Plain': null })
  })

  it('come along when a view is copied', async () => {
    const { org, auth } = await createViewsOrgWith(sql, ['admin'])
    const me = withOrgHeader(auth, org.slug)
    const view = await createBoard(me, [URGENT])
    const copy = await $fetch<Detail>(`/api/views/${view.id}/copy`, { method: 'POST', body: { name: 'test-views copy' }, ...me })
    expect(copy.tabs[0]!.definition.colors).toEqual([URGENT])
  })
})

describe('the card colors of a card\'s board', () => {
  it('belong to the card, sit beside its sort, and only its editors change them', async () => {
    const { org, auth } = await createViewsOrgWith(sql, ['member'])
    const owner = withOrgHeader(auth, org.slug)
    const reader = await createViewsRole(sql, org.id, ['views.use', 'records.access', 'records.entries.read', 'records.read'])
    const sam = await addViewsMember(sql, org.id, [reader])
    const samOpts = withOrgHeader(sam.auth, org.slug)
    const one = await feature(owner, ['test-views Urgent a', 'test-views b'])
    await $fetch(`/api/records/entries/task/${one}/shares`, { method: 'POST', body: { userId: sam.user.id }, ...owner })

    const viewId = `builtin.subtasks.${one}`
    const board = (await $fetch<Detail>(`/api/views/${viewId}`, owner)).tabs[0]!
    expect(board.recordColors).toBeNull()

    expect((await setColors(owner, viewId, board.id, [URGENT])).colors).toEqual([URGENT])
    expect(await colors(samOpts, viewId, board.id)).toEqual({ 'test-views Urgent a': 'red', 'test-views b': null })
    expect((await $fetch<Detail>(`/api/views/${viewId}`, samOpts)).tabs[0]!.recordColors).toEqual([URGENT])
    expect((await setColors(samOpts, viewId, board.id, []).catch(e => e)).statusCode).toBe(403)

    const sorted = await $fetch(`/api/views/${viewId}/tabs/${board.id}/record-sort`, { method: 'PUT', body: { sort: { field: 'name', dir: 'asc' } }, ...owner })
    expect(sorted).toEqual({ colors: [URGENT], sort: { field: 'name', dir: 'asc' } })
    expect(await setColors(owner, viewId, board.id, null)).toEqual({ sort: { field: 'name', dir: 'asc' } })
    expect(await colors(owner, viewId, board.id)).toEqual({ 'test-views Urgent a': null, 'test-views b': null })
  })

  it('aren\'t kept by a stored view this way', async () => {
    const { org, auth } = await createViewsOrgWith(sql, ['admin'])
    const me = withOrgHeader(auth, org.slug)
    const view = await createBoard(me, [])
    expect((await setColors(me, view.id, view.tabs[0]!.id, [URGENT]).catch(e => e)).statusCode).toBe(400)
  })
})
