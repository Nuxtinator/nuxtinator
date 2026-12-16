// The views pinned for everyone in the org and the ones the caller starred,
// and the org's folders (server/utils/shelf.ts), shared by the landing page
// and a view's header. Cached per org, since switching orgs is an SPA
// navigation. A change shows at once and goes back if the save fails;
// pinning, unpinning, unstarring and moving a view between folders offer Undo.
// People with views.pin also arrange the order of the Everyone and Teams
// lists and of each folder's views.
import type { ViewsFolder, ViewsListItem, ViewsShelf } from '../utils/views-types'

const inflight = new Map<string, Promise<void>>()

interface ShelfView {
  id: string
  name: string
}

const EMPTY: ViewsShelf = { pinned: [], starred: [], folders: [], canPin: false }

export function useViewsShelf() {
  const cache = useState<Record<string, ViewsShelf>>('views:shelf', () => ({}))
  const orgKey = useRecordsOrgKey()
  const toast = useToast()
  const { items, refresh: refreshList } = useViewsList()

  const shelf = computed(() => cache.value[orgKey.value] ?? EMPTY)

  function store(key: string, next: ViewsShelf) {
    cache.value = { ...cache.value, [key]: next }
  }

  async function refresh(): Promise<void> {
    const key = orgKey.value
    store(key, await $fetch<ViewsShelf>('/api/views/shelf'))
  }

  /** Fetches it once per org; until it arrives nothing shows as pinned or starred. */
  function ensure(): void {
    const key = orgKey.value
    if (key in cache.value || inflight.has(key)) return
    inflight.set(key, refresh()
      .catch(() => {
        // Pins and stars show as off; the next landing-page visit refetches.
      })
      .finally(() => {
        inflight.delete(key)
      }))
  }

  const isPinned = (id: string) => shelf.value.pinned.includes(id)
  const isStarred = (id: string) => shelf.value.starred.includes(id)

  // Shows `optimistic` now, saves with `request` and keeps what the server
  // returns; on failure puts the shelf back and says so.
  async function save(optimistic: ViewsShelf, request: () => Promise<ViewsShelf>, failed: string): Promise<boolean> {
    const key = orgKey.value
    const before = cache.value[key] ?? EMPTY
    store(key, optimistic)
    try {
      store(key, await request())
      return true
    } catch (err) {
      store(key, before)
      toast.add({ color: 'error', title: recordsErrorMessage(err, failed) })
      return false
    }
  }

  function undoToast(icon: string, title: string, undo: () => void) {
    toast.add({ icon, title, actions: [{ label: 'Undo', color: 'neutral', variant: 'outline', onClick: undo }] })
  }

  async function setPinned(view: ShelfView, on: boolean, undoable = true): Promise<boolean> {
    const s = shelf.value
    const order = s.pinned
    const pinned = on ? [...order.filter(id => id !== view.id), view.id] : order.filter(id => id !== view.id)
    const ok = await save(
      { ...s, pinned },
      () => $fetch<ViewsShelf>(`/api/views/pins/${view.id}`, { method: on ? 'PUT' : 'DELETE' }),
      on ? 'Failed to pin the view' : 'Failed to unpin the view'
    )
    if (ok && undoable) {
      undoToast(on ? 'i-lucide-pin' : 'i-lucide-pin-off', on ? `${view.name} pinned for everyone` : `${view.name} unpinned`, async () => {
        // Pinning again puts it last; the order from before puts it back in its place.
        if (await setPinned(view, !on, false) && !on) await setPinOrder(order)
      })
    }
    return ok
  }

  function togglePin(view: ShelfView): Promise<boolean> {
    return setPinned(view, !isPinned(view.id))
  }

  function setPinOrder(ids: string[]): Promise<boolean> {
    const s = shelf.value
    return save(
      { ...s, pinned: ids.filter(id => s.pinned.includes(id)) },
      () => $fetch<ViewsShelf>('/api/views/pins', { method: 'PUT', body: { viewIds: ids } }),
      'Failed to reorder the pinned views'
    )
  }

  async function setStarred(view: ShelfView, on: boolean, undoable = true): Promise<boolean> {
    const s = shelf.value
    const starred = on ? [...s.starred.filter(id => id !== view.id), view.id] : s.starred.filter(id => id !== view.id)
    const ok = await save(
      { ...s, starred },
      () => $fetch<ViewsShelf>(`/api/views/stars/${view.id}`, { method: on ? 'PUT' : 'DELETE' }),
      on ? 'Failed to star the view' : 'Failed to remove the star'
    )
    if (ok && undoable && !on) {
      undoToast('i-lucide-star-off', `${view.name} removed from Starred`, () => { setStarred(view, true, false) })
    }
    return ok
  }

  function toggleStar(view: ShelfView): Promise<boolean> {
    return setStarred(view, !isStarred(view.id))
  }

  function setFolderOpen(folder: ViewsFolder, open: boolean): Promise<boolean> {
    const s = shelf.value
    return save(
      { ...s, folders: s.folders.map(f => f.id === folder.id ? { ...f, open } : f) },
      () => $fetch<ViewsShelf>(`/api/views/folders/${folder.id}/open`, { method: open ? 'PUT' : 'DELETE' }),
      open ? 'Failed to keep the folder open' : 'Failed to keep the folder closed'
    )
  }

  /** Adds a folder after the others; resolves to its id, or null when it failed. */
  async function createFolder(name: string): Promise<string | null> {
    const key = orgKey.value
    try {
      const { folderId, ...next } = await $fetch<ViewsShelf & { folderId: string }>('/api/views/folders', { method: 'POST', body: { name } })
      store(key, next)
      return folderId
    } catch (err) {
      toast.add({ color: 'error', title: recordsErrorMessage(err, 'Failed to create the folder') })
      return null
    }
  }

  function renameFolder(folder: ViewsFolder, name: string): Promise<boolean> {
    const s = shelf.value
    return save(
      { ...s, folders: s.folders.map(f => f.id === folder.id ? { ...f, name } : f) },
      () => $fetch<ViewsShelf>(`/api/views/folders/${folder.id}`, { method: 'PATCH', body: { name } }),
      'Failed to rename the folder'
    )
  }

  /**
   * Puts a list in this order for everyone: the top of Everyone or Teams
   * (`folderId` null) or one folder's views. Other lists' positions settle
   * once the save returns.
   */
  async function arrange(folderId: string | null, order: ViewsListItem[]): Promise<boolean> {
    const at = new Map(order.map((item, i) => [`${item.kind}:${item.id}`, i]))
    const beforeItems = items.value
    items.value = items.value.map(v => at.has(`view:${v.id}`) ? { ...v, listPosition: at.get(`view:${v.id}`)! } : v)
    const s = shelf.value
    const ok = await save(
      { ...s, folders: s.folders.map(f => at.has(`folder:${f.id}`) ? { ...f, position: at.get(`folder:${f.id}`)! } : f) },
      () => $fetch<ViewsShelf>('/api/views/order', { method: 'PUT', body: { folderId, items: order } }),
      'Failed to arrange the views'
    )
    if (!ok) {
      items.value = beforeItems
      return false
    }
    await refreshList()
    return true
  }

  /** Moves `item` one place up or down in `order`, the list it's shown in. */
  function moveInList(folderId: string | null, order: ViewsListItem[], item: ViewsListItem, by: -1 | 1): Promise<boolean> {
    const from = order.findIndex(i => i.kind === item.kind && i.id === item.id)
    const to = from + by
    if (from < 0 || to < 0 || to >= order.length) return Promise.resolve(false)
    const next = [...order]
    ;[next[from], next[to]] = [next[to]!, next[from]!]
    return arrange(folderId, next)
  }

  async function deleteFolder(folder: ViewsFolder): Promise<boolean> {
    const s = shelf.value
    const ok = await save(
      { ...s, folders: s.folders.filter(f => f.id !== folder.id) },
      () => $fetch<ViewsShelf>(`/api/views/folders/${folder.id}`, { method: 'DELETE' }),
      'Failed to delete the folder'
    )
    if (ok) items.value = items.value.map(v => v.folderId === folder.id ? { ...v, folderId: null } : v)
    return ok
  }

  const folderName = (id: string | null) => shelf.value.folders.find(f => f.id === id)?.name

  /** Puts a view in a folder for everyone in the org, or takes it out with null. */
  async function moveToFolder(view: ShelfView, folderId: string | null, undoable = true): Promise<boolean> {
    const before = items.value.find(v => v.id === view.id)?.folderId ?? null
    const set = (to: string | null) => {
      items.value = items.value.map(v => v.id === view.id ? { ...v, folderId: to, listPosition: to === v.folderId ? v.listPosition : null } : v)
    }
    set(folderId)
    try {
      await $fetch(`/api/views/${view.id}`, { method: 'PATCH', body: { folderId } })
    } catch (err) {
      set(before)
      toast.add({ color: 'error', title: recordsErrorMessage(err, 'Failed to move the view') })
      return false
    }
    if (undoable) {
      const to = folderName(folderId)
      undoToast('i-lucide-folder-input', to ? `${view.name} moved to ${to}` : `${view.name} taken out of ${folderName(before) ?? 'its folder'}`, () => {
        moveToFolder(view, before, false)
      })
    }
    return true
  }

  return {
    shelf,
    refresh,
    ensure,
    isPinned,
    isStarred,
    togglePin,
    toggleStar,
    setPinOrder,
    setFolderOpen,
    createFolder,
    renameFolder,
    arrange,
    moveInList,
    deleteFolder,
    moveToFolder
  }
}
