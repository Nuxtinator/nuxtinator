// Folders on the landing page: people with views.pin create, rename, reorder
// and delete them and put views open to Everyone or a team in them; each
// person sees only the folders holding a view they can open, keeps their own
// choice of which are expanded, and deleting a folder keeps its views.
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

interface Folder { id: string, name: string, open: boolean }
interface Shelf { pinned: string[], starred: string[], folders: Folder[], canPin: boolean }
interface Summary { id: string, folderId: string | null }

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

async function expectStatus(promise: Promise<unknown>, statusCode: number): Promise<void> {
  await expect(promise).rejects.toMatchObject({ statusCode })
}

describe('folders', () => {
  it('are created, renamed, reordered and deleted by people with views.pin', async () => {
    const { org, auth } = await createViewsOrgWith(sql, ['admin'])
    const admin = withOrgHeader(auth, org.slug)
    const sam = withOrgHeader((await addViewsMember(sql, org.id)).auth, org.slug)

    const a = (await newFolder(admin, 'test-views Tech')).folderId
    const b = (await newFolder(admin, 'test-views Finance')).folderId
    expect((await shelf(admin)).folders.map(f => f.id)).toEqual([a, b])

    await $fetch(`/api/views/folders/${a}`, { method: 'PATCH', body: { name: 'test-views Tech inventory' }, ...admin })
    const reordered = await $fetch<Shelf>('/api/views/folders', { method: 'PUT', body: { folderIds: [b] }, ...admin })
    expect(reordered.folders.map(f => [f.id, f.name])).toEqual([[b, 'test-views Finance'], [a, 'test-views Tech inventory']])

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
    expect((await shelf(sam)).folders).toEqual([{ id: shown, name: 'test-views Shown', open: false }])
    await expectStatus($fetch(`/api/views/folders/${empty}/open`, { method: 'PUT', ...sam }), 404)

    expect((await $fetch<Shelf>(`/api/views/folders/${shown}/open`, { method: 'PUT', ...sam })).folders[0]!.open).toBe(true)
    expect((await shelf(admin)).folders.find(f => f.id === shown)!.open).toBe(false)
    expect((await $fetch<Shelf>(`/api/views/folders/${shown}/open`, { method: 'DELETE', ...sam })).folders[0]!.open).toBe(false)

    await $fetch(`/api/views/${view.id}`, { method: 'PATCH', body: { visibility: 'private' }, ...admin })
    expect((await shelf(sam)).folders).toEqual([])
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
    expect(listed.folders).toEqual([{ id: folder, name: 'test-views Tech' }])
    expect(listed.views.find(v => v.id === view.id)?.folder).toEqual({ id: folder, name: 'test-views Tech' })

    expect((await callMcpTool(token, 'views_delete_folder', { org: org.slug, folder })).isError).toBeFalsy()
    expect(await folderOf(admin, view.id)).toBeNull()
  })
})
