// The views this person opened since the page loaded, as they last looked:
// opening one again shows it at once while it's fetched afresh. Keyed by
// person and org, since signing out and switching orgs both keep the page.
import type { ViewDetail, ViewRecords } from '../utils/views-types'

const MAX_VIEWS = 10

interface SeenView {
  view: ViewDetail
  /** Boards' feeds by tab. */
  feeds: Map<string, ViewRecords>
}

// SSR is off, so plain module state is safe. Oldest first.
const seen = new Map<string, SeenView>()

export function useViewsLastSeen() {
  const { user } = useAuth()
  const orgKey = useRecordsOrgKey()
  const keyOf = (viewId: string) =>
    `${(user.value as { id?: string } | null)?.id ?? ''}:${orgKey.value}:${viewId}`

  function lastSeen(viewId: string): SeenView | null {
    return seen.get(keyOf(viewId)) ?? null
  }

  function rememberView(viewId: string, view: ViewDetail): void {
    const key = keyOf(viewId)
    const feeds = seen.get(key)?.feeds ?? new Map<string, ViewRecords>()
    seen.delete(key)
    seen.set(key, { view, feeds })
    if (seen.size > MAX_VIEWS) seen.delete(seen.keys().next().value!)
  }

  function rememberFeed(viewId: string, feed: ViewRecords): void {
    seen.get(keyOf(viewId))?.feeds.set(feed.tabId, feed)
  }

  function forget(viewId: string): void {
    seen.delete(keyOf(viewId))
  }

  return { lastSeen, rememberView, rememberFeed, forget }
}
