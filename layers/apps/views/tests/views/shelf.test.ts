// Views pinned for everyone and views each person stars: only people with
// views.pin pin, only views open to Everyone can be pinned, pins keep the
// order they're arranged in, stars are each person's own, and a view drops
// off both for someone who can no longer open it. A pinned view's summary
// counts its records per status and lists the next open ones by due date.
import { describe, it, expect, afterEach } from 'vitest'
import { $fetch } from '@nuxt/test-utils/e2e'
import {
  getHostAdminDb,
  cleanupViewsTestData,
  createViewsOrgWith,
  addViewsMember,
  withOrgHeader
} from '../helpers'

const sql = getHostAdminDb()
afterEach(async () => { await cleanupViewsTestData(sql) })

type Opts = ReturnType<typeof withOrgHeader>

interface Shelf {
  pinned: string[]
  starred: string[]
  canPin: boolean
}

async function createView(opts: Opts, name: string, body: Record<string, unknown> = {}): Promise<{ id: string }> {
  return await $fetch<{ id: string }>('/api/views', {
    method: 'POST',
    body: { name, recordTypeKey: 'task', tab: { layout: 'kanban', definition: { groupField: 'status' } }, ...body },
    ...opts
  })
}

const shelf = (opts: Opts) => $fetch<Shelf>('/api/views/shelf', opts)
const pin = (opts: Opts, id: string) => $fetch<Shelf>(`/api/views/pins/${id}`, { method: 'PUT', ...opts })
const unpin = (opts: Opts, id: string) => $fetch<Shelf>(`/api/views/pins/${id}`, { method: 'DELETE', ...opts })
const star = (opts: Opts, id: string) => $fetch<Shelf>(`/api/views/stars/${id}`, { method: 'PUT', ...opts })
const unstar = (opts: Opts, id: string) => $fetch<Shelf>(`/api/views/stars/${id}`, { method: 'DELETE', ...opts })

async function expectStatus(promise: Promise<unknown>, statusCode: number): Promise<void> {
  await expect(promise).rejects.toMatchObject({ statusCode })
}

describe('pins and stars', () => {
  it('pins views open to everyone for every member, in the order arranged', async () => {
    const { org, auth } = await createViewsOrgWith(sql, ['admin'])
    const admin = withOrgHeader(auth, org.slug)
    const sam = withOrgHeader((await addViewsMember(sql, org.id)).auth, org.slug)
    const a = await createView(admin, 'test-views A', { visibility: 'org' })
    const b = await createView(admin, 'test-views B', { visibility: 'org' })
    const c = await createView(admin, 'test-views C', { visibility: 'org' })

    expect((await shelf(admin)).canPin).toBe(true)
    expect((await shelf(sam)).canPin).toBe(false)

    await pin(admin, a.id)
    await pin(admin, b.id)
    await pin(admin, c.id)
    await pin(admin, a.id)
    expect((await shelf(sam)).pinned).toEqual([a.id, b.id, c.id])

    expect((await $fetch<Shelf>('/api/views/pins', { method: 'PUT', body: { viewIds: [c.id, a.id] }, ...admin })).pinned)
      .toEqual([c.id, a.id, b.id])
    expect((await unpin(admin, a.id)).pinned).toEqual([c.id, b.id])
    expect((await shelf(sam)).pinned).toEqual([c.id, b.id])
  })

  it('needs views.pin, and a view open to everyone', async () => {
    const { org, auth } = await createViewsOrgWith(sql, ['admin'])
    const admin = withOrgHeader(auth, org.slug)
    const sam = withOrgHeader((await addViewsMember(sql, org.id)).auth, org.slug)
    const open = await createView(admin, 'test-views Open', { visibility: 'org' })
    const own = await createView(admin, 'test-views Own')

    await expectStatus(pin(sam, open.id), 403)
    await expectStatus(pin(admin, own.id), 400)
    await expectStatus(pin(admin, 'builtin.my-tasks'), 400)
    await pin(admin, open.id)
    await expectStatus(unpin(sam, open.id), 403)
  })

  it('leaves a pinned view out for people who can no longer open it', async () => {
    const { org, auth } = await createViewsOrgWith(sql, ['admin'])
    const admin = withOrgHeader(auth, org.slug)
    const sam = withOrgHeader((await addViewsMember(sql, org.id)).auth, org.slug)
    const view = await createView(admin, 'test-views Narrowed', { visibility: 'org' })
    await pin(admin, view.id)

    await $fetch(`/api/views/${view.id}`, { method: 'PATCH', body: { visibility: 'private' }, ...admin })
    expect((await shelf(sam)).pinned).toEqual([])
    expect((await shelf(admin)).pinned).toEqual([view.id])
  })

  it('keeps stars per person, for views they can open', async () => {
    const { org, auth } = await createViewsOrgWith(sql, ['member'])
    const me = withOrgHeader(auth, org.slug)
    const sam = withOrgHeader((await addViewsMember(sql, org.id)).auth, org.slug)
    const mine = await createView(me, 'test-views Mine')
    const shared = await createView(me, 'test-views Shared', { visibility: 'org' })

    await star(me, mine.id)
    expect((await star(me, shared.id)).starred).toEqual([mine.id, shared.id])
    expect((await shelf(sam)).starred).toEqual([])
    await expectStatus(star(sam, mine.id), 404)
    await star(sam, shared.id)
    expect((await unstar(me, shared.id)).starred).toEqual([mine.id])
    expect((await shelf(sam)).starred).toEqual([shared.id])

    await $fetch(`/api/views/${mine.id}`, { method: 'DELETE', ...me })
    expect((await shelf(me)).starred).toEqual([])
  })
})

describe('view summary', () => {
  it('counts records per status and lists the next open ones by due date', async () => {
    const { org, auth } = await createViewsOrgWith(sql, ['admin'])
    const admin = withOrgHeader(auth, org.slug)
    const view = await createView(admin, 'test-views Summary', { visibility: 'org', definition: { picked: true } })
    const add = (fields: Record<string, unknown>) =>
      $fetch(`/api/views/${view.id}/cards`, { method: 'POST', body: { fields }, ...admin })
    await add({ name: 'test-views Later', due_date: '2099-03-01' })
    await add({ name: 'test-views Sooner', due_date: '2099-01-01', status: 'in_progress' })
    await add({ name: 'test-views Undated' })
    await add({ name: 'test-views Finished', status: 'done', due_date: '2000-01-01' })

    const summary = await $fetch<{
      total: number
      statuses: Array<{ key: string, count: number, closed: boolean }>
      upcoming: Array<{ name: string, due: string | null }>
    }>(`/api/views/${view.id}/summary`, admin)

    expect(summary.total).toBe(4)
    expect(Object.fromEntries(summary.statuses.map(s => [s.key, s.count]))).toMatchObject({ in_progress: 1, done: 1 })
    expect(summary.upcoming.map(r => [r.name, r.due])).toEqual([
      ['test-views Sooner', '2099-01-01'],
      ['test-views Later', '2099-03-01'],
      ['test-views Undated', null]
    ])
  })
})
