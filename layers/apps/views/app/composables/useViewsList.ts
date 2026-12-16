// The accessible-views list (landing page + sidebar) and view creation.
// Grouping is presentation, by audience: views open to a team or everyone
// are the team's whoever owns them; private views are mine when I own them,
// else shared with me by name. Built-in views come as their own list.

import type {
  ViewDetail,
  ViewSummary,
  ViewsLayout,
  ViewsVisibility
} from '../utils/views-types'

export interface ViewsCreateInput {
  name: string
  icon?: string
  recordTypeKey: string
  visibility?: ViewsVisibility
  /** With visibility 'teams': the teams it opens to, and each one's level. */
  teamIds?: string[]
  teamLevels?: Record<string, 'view' | 'edit'>
  /** With visibility 'org': Everyone's level. */
  orgLevel?: 'view' | 'edit'
  /** A landing-page folder to put it in (views.pin). */
  folderId?: string
  /** View-level: base filter, hand-picked records. */
  definition?: Record<string, unknown>
  /** The view's first tab. */
  tab: { name?: string, layout: ViewsLayout, definition?: Record<string, unknown> }
}

export function useViewsList() {
  const { user } = useAuth()
  const items = useState<ViewSummary[]>('views:views', () => [])
  const builtIns = useState<ViewSummary[]>('views:builtins', () => [])
  const pending = ref(false)
  const error = ref<string | null>(null)

  let requestId = 0
  async function refresh(): Promise<void> {
    const id = ++requestId
    pending.value = true
    try {
      const res = await $fetch<{ items: ViewSummary[], builtIns: ViewSummary[] }>('/api/views')
      if (id !== requestId) return
      items.value = res.items
      builtIns.value = res.builtIns
      error.value = null
    } catch (err) {
      if (id !== requestId) return
      error.value = recordsErrorMessage(err, 'Failed to load views')
    } finally {
      if (id === requestId) pending.value = false
    }
  }

  const myId = computed<string | null>(() => (user.value as { id?: string } | null)?.id ?? null)
  const teamViews = computed(() => items.value.filter(v => v.visibility !== 'private'))
  const mine = computed(() =>
    items.value.filter(v => v.visibility === 'private' && v.ownerId === myId.value))
  const sharedWithMe = computed(() =>
    items.value.filter(v => v.visibility === 'private' && v.ownerId !== myId.value))

  async function create(input: ViewsCreateInput): Promise<ViewDetail> {
    const created = await $fetch<ViewDetail>('/api/views', {
      method: 'POST',
      body: input
    })
    await refresh()
    return created
  }

  return { items, builtIns, pending, error, refresh, teamViews, mine, sharedWithMe, create }
}
