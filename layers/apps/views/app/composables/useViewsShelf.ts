// The views pinned for everyone in the org and the ones the caller starred
// (server/utils/shelf.ts), shared by the landing page and a view's header.
// Cached per org, since switching orgs is an SPA navigation. A change shows
// at once and goes back if the save fails; pinning, unpinning and unstarring
// offer Undo.
import type { ViewsShelf } from '../utils/views-types'

const inflight = new Map<string, Promise<void>>()

interface ShelfView {
  id: string
  name: string
}

const EMPTY: ViewsShelf = { pinned: [], starred: [], canPin: false }

export function useViewsShelf() {
  const cache = useState<Record<string, ViewsShelf>>('views:shelf', () => ({}))
  const orgKey = useRecordsOrgKey()
  const toast = useToast()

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

  return { shelf, refresh, ensure, isPinned, isStarred, togglePin, toggleStar, setPinOrder }
}
