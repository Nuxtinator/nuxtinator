// Folders on the landing page: people with views.pin create, rename and
// delete them, put views open to Everyone or a team in them, and arrange the
// lists' folders and views in any order; each person sees only the folders
// holding a view they can open, keeps their own choice of which are expanded,
// and deleting a folder keeps its views.
import { describe, it, expect, afterEach } from 'vitest'
import { $fetch } from '@nuxt/test-utils/e2e'
import {
  getHostAdminDb,
  cleanupViewsTestData,
  createViewsOrgWith,
  addViewsMember,
  withOrgHeader,
  issueMcpBearer,
  callMcpTool
} from '../helpers'

const sql = getHostAdminDb()
afterEach(async () => { await cleanupViewsTestData(sql) })

type Opts = ReturnType<typeof withOrgHeader>

interface Folder { id: string, name: string, position: number, open: boolean }
interface Shelf { pinned: string[], starred: string[], folders: Folder[], canPin: boolean }
interface Summary { id: string, folderId: string | null, listPosition: number | null }

async function createView(opts: Opts, name: string, body: Record<string, unknown> = {}): Promise<{ id: string, folderId: string | null }> {
  return await $fetch<{ id: string, folderId: string | null }>('/api/views', {
    method: 'POST',
    body: { name, recordTypeKey: 'task', tab: { layout: 'kanban', definition: { groupField: 'status' } }, ...body },
    ...opts
  })
}

const shelf = (opts: Opts) => $fetch<Shelf>('/api/views/shelf', opts)
const newFolder = (opts: Opts, name: string) =>
  $fetch<Shelf & { folderId: string }>('/api/views/folders', { method: 'POST', body: { name }, ...opts })
const setFolder = (opts: Opts, viewId: string, folderId: string | null) =>
  $fetch<{ folderId: string | null }>(`/api/views/${viewId}`, { method: 'PATCH', body: { folderId }, ...opts })
const folderOf = async (opts: Opts, viewId: string) =>
  (await $fetch<{ items: Summary[] }>('/api/views', opts)).items.find(v => v.id === viewId)?.folderId

const order = (opts: Opts, folderId: string | null, items: Array<{ kind: 'folder' | 'view', id: string }>) =>
  $fetch<Shelf>('/api/views/order', { method: 'PUT', body: { folderId, items }, ...opts })
const positions = async (opts: Opts) => {
  const s = await shelf(opts)
  const views = (await $fetch<{ items: Summary[] }>('/api/views', opts)).items
  return new Map<string, number | null>([...s.folders.map(f => [f.id, f.position] as const), ...views.map(v => [v.id, v.listPosition] as const)])
}

async function expectStatus(promise: Promise<unknown>, statusCode: number): Promise<void> {
  await expect(promise).rejects.toMatchObject({ statusCode })
}

describe('folders', () => {
  it('are created, renamed and deleted by people with views.pin', async () => {
    const { org, auth } = await createViewsOrgWith(sql, ['admin'])
    const admin = withOrgHeader(auth, org.slug)
    const sam = withOrgHeader((await addViewsMember(sql, org.id)).auth, org.slug)

    const a = (await newFolder(admin, 'test-views Tech')).folderId
    const b = (await newFolder(admin, 'test-views Finance')).folderId
    expect((await shelf(admin)).folders.map(f => f.id)).toEqual([a, b])

    const renamed = await $fetch<Shelf>(`/api/views/folders/${a}`, { method: 'PATCH', body: { name: 'test-views Tech inventory' }, ...admin })
    expect(renamed.folders.map(f => f.name)).toEqual(['test-views Tech inventory', 'test-views Finance'])

    await expectStatus(newFolder(sam, 'test-views Mine'), 403)
    await expectStatus($fetch(`/api/views/folders/${a}`, { method: 'PATCH', body: { name: 'x' }, ...sam }), 403)
    await expectStatus($fetch(`/api/views/folders/${a}`, { method: 'DELETE', ...sam }), 403)
    await expectStatus(newFolder(admin, '  '), 400)

    expect((await $fetch<Shelf>(`/api/views/folders/${b}`, { method: 'DELETE', ...admin })).folders.map(f => f.id)).toEqual([a])
  })

  it('hold views open to everyone or a team, and deleting one keeps its views', async () => {
    const { org, auth } = await createViewsOrgWith(sql, ['admin'])
    const admin = withOrgHeader(auth, org.slug)
    const sam = withOrgHeader((await addViewsMember(sql, org.id)).auth, org.slug)
    const folder = (await newFolder(admin, 'test-views Tech')).folderId

    const created = await createView(admin, 'test-views Servers', { visibility: 'org', folderId: folder })
    expect(created.folderId).toBe(folder)
    const domains = await createView(admin, 'test-views Domains', { visibility: 'org' })
    const own = await createView(admin, 'test-views Own')

    await setFolder(admin, domains.id, folder)
    expect(await folderOf(sam, domains.id)).toBe(folder)
    await expectStatus(setFolder(sam, domains.id, null), 403)
    await expectStatus(setFolder(admin, own.id, folder), 400)
    await expectStatus(createView(admin, 'test-views Private', { folderId: folder }), 400)
    await expectStatus(setFolder(admin, 'builtin.my-tasks', folder), 400)
    await expectStatus(setFolder(admin, domains.id, '00000000-0000-0000-0000-000000000000'), 404)

    await setFolder(admin, domains.id, null)
    expect(await folderOf(admin, domains.id)).toBeNull()

    await $fetch(`/api/views/folders/${folder}`, { method: 'DELETE', ...admin })
    expect(await folderOf(admin, created.id)).toBeNull()
    expect((await $fetch<{ items: Summary[] }>('/api/views', sam)).items.map(v => v.id)).toContain(created.id)
  })

  it('show only to people who can open a view in them, and stay open per person', async () => {
    const { org, auth } = await createViewsOrgWith(sql, ['admin'])
    const admin = withOrgHeader(auth, org.slug)
    const sam = withOrgHeader((await addViewsMember(sql, org.id)).auth, org.slug)
    const shown = (await newFolder(admin, 'test-views Shown')).folderId
    const empty = (await newFolder(admin, 'test-views Empty')).folderId
    const view = await createView(admin, 'test-views Software', { visibility: 'org', folderId: shown })

    expect((await shelf(admin)).folders.map(f => f.id)).toEqual([shown, empty])
    expect((await shelf(sam)).folders).toEqual([{ id: shown, name: 'test-views Shown', position: 0, open: false }])
    await expectStatus($fetch(`/api/views/folders/${empty}/open`, { method: 'PUT', ...sam }), 404)

    expect((await $fetch<Shelf>(`/api/views/folders/${shown}/open`, { method: 'PUT', ...sam })).folders[0]!.open).toBe(true)
    expect((await shelf(admin)).folders.find(f => f.id === shown)!.open).toBe(false)
    expect((await $fetch<Shelf>(`/api/views/folders/${shown}/open`, { method: 'DELETE', ...sam })).folders[0]!.open).toBe(false)

    await $fetch(`/api/views/${view.id}`, { method: 'PATCH', body: { visibility: 'private' }, ...admin })
    expect((await shelf(sam)).folders).toEqual([])
  })

  it('arrange with views in any order, for the whole list or one folder', async () => {
    const { org, auth } = await createViewsOrgWith(sql, ['admin'])
    const admin = withOrgHeader(auth, org.slug)
    const sam = withOrgHeader((await addViewsMember(sql, org.id)).auth, org.slug)
    const tech = (await newFolder(admin, 'test-views Tech')).folderId
    const daily = await createView(admin, 'test-views Daily', { visibility: 'org' })
    const weekly = await createView(admin, 'test-views Weekly', { visibility: 'org' })
    const servers = await createView(admin, 'test-views Servers', { visibility: 'org', folderId: tech })
    const domains = await createView(admin, 'test-views Domains', { visibility: 'org', folderId: tech })

    // Nobody placed the views yet: the folder (placed when made) comes first.
    let at = await positions(sam)
    expect(at.get(tech)).toBe(0)
    expect(at.get(daily.id)).toBeNull()

    await order(admin, null, [{ kind: 'view', id: weekly.id }, { kind: 'view', id: daily.id }, { kind: 'folder', id: tech }])
    at = await positions(sam)
    expect([at.get(weekly.id), at.get(daily.id), at.get(tech)]).toEqual([0, 1, 2])

    // Arranging part of the list puts the rest after, in their order.
    await order(admin, null, [{ kind: 'folder', id: tech }])
    at = await positions(sam)
    expect([at.get(tech), at.get(weekly.id), at.get(daily.id)]).toEqual([0, 1, 2])

    await order(admin, tech, [{ kind: 'view', id: servers.id }, { kind: 'view', id: domains.id }])
    at = await positions(sam)
    expect([at.get(servers.id), at.get(domains.id)]).toEqual([0, 1])

    // A view moved to another list starts unplaced there.
    await setFolder(admin, domains.id, null)
    expect((await positions(admin)).get(domains.id)).toBeNull()
    // A new folder goes after everything placed.
    const later = (await newFolder(admin, 'test-views Later')).folderId
    expect((await positions(admin)).get(later)).toBe(3)

    await expectStatus(order(sam, null, [{ kind: 'view', id: daily.id }]), 403)
    await expectStatus(order(admin, '00000000-0000-0000-0000-000000000000', []), 404)
  })

  it('are listed and arranged over MCP', async () => {
    const { org, auth, user } = await createViewsOrgWith(sql, ['admin'])
    const admin = withOrgHeader(auth, org.slug)
    const view = await createView(admin, 'test-views Repos', { visibility: 'org' })
    const { token } = await issueMcpBearer(sql, user.id, ['views.use', 'views.pin'])

    const saved = await callMcpTool(token, 'views_save_folder', { org: org.slug, name: 'test-views Tech' })
    expect(saved.isError).toBeFalsy()
    const folder = (saved.structuredContent as { folder: string }).folder
    expect((await callMcpTool(token, 'views_set_folder', { org: org.slug, view: view.id, folder })).isError).toBeFalsy()

    const listed = (await callMcpTool(token, 'views_list', { org: org.slug })).structuredContent as {
      folders: Array<{ id: string, name: string }>
      views: Array<{ id: string, folder?: { id: string, name: string } | null }>
    }
    expect(listed.folders).toEqual([{ id: folder, name: 'test-views Tech', position: 0 }])
    expect(listed.views.find(v => v.id === view.id)?.folder).toEqual({ id: folder, name: 'test-views Tech' })

    const other = await createView(admin, 'test-views Daily', { visibility: 'org' })
    const arranged = await callMcpTool(token, 'views_arrange', { org: org.slug, items: [{ kind: 'view', id: other.id }, { kind: 'folder', id: folder }] })
    expect(arranged.isError).toBeFalsy()
    expect((await shelf(admin)).folders[0]!.position).toBe(1)

    expect((await callMcpTool(token, 'views_delete_folder', { org: org.slug, folder })).isError).toBeFalsy()
    expect(await folderOf(admin, view.id)).toBeNull()
  })
})
