import { useActiveOrg } from '#tenant'
import type { FeedbackProject } from '../utils/feedback-types'

// The caller's feedback projects with their inbox counts, shared by the
// sidebar and the pages. Keyed by the active org so switching orgs never shows
// the previous org's projects.
export function useFeedbackProjects() {
  const { slug } = useActiveOrg()
  const orgKey = computed(() => slug.value ?? 'default')
  const state = useState<Record<string, FeedbackProject[] | undefined>>('feedback-projects', () => ({}))
  const loading = useState<boolean>('feedback-projects-loading', () => false)
  const error = useState<string | null>('feedback-projects-error', () => null)

  const projects = computed(() => state.value[orgKey.value] ?? [])
  const loaded = computed(() => state.value[orgKey.value] !== undefined)

  async function refresh(): Promise<void> {
    const key = orgKey.value
    loading.value = true
    try {
      const rows = await $fetch<FeedbackProject[]>('/api/feedback/projects')
      state.value = { ...state.value, [key]: rows }
      error.value = null
    } catch (err: any) {
      error.value = err?.data?.statusMessage || err?.message || 'Failed to load projects'
    } finally {
      loading.value = false
    }
  }

  async function ensure(): Promise<void> {
    if (!loaded.value) await refresh()
  }

  function upsert(p: FeedbackProject) {
    const list = [...projects.value]
    const i = list.findIndex(x => x.id === p.id)
    if (i >= 0) list.splice(i, 1, { ...list[i]!, ...p })
    else list.push({ ...p, counts: p.counts ?? { open: 0, new: 0, unread: 0 } })
    state.value = { ...state.value, [orgKey.value]: list }
  }

  function remove(id: string) {
    state.value = { ...state.value, [orgKey.value]: projects.value.filter(p => p.id !== id) }
  }

  watch(orgKey, () => {
    if (!loaded.value) refresh()
  })

  return { projects, loaded, loading, error, refresh, ensure, upsert, remove }
}

const LAST_PROJECT_KEY = 'feedback:last-project'

export function rememberFeedbackProject(id: string) {
  try {
    localStorage.setItem(LAST_PROJECT_KEY, id)
  } catch { /* private mode */ }
}

export function lastFeedbackProject(): string | null {
  try {
    return localStorage.getItem(LAST_PROJECT_KEY)
  } catch {
    return null
  }
}
