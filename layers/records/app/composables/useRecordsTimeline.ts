// Merged comments + activity pager for one record's timeline. The two
// streams page independently — each keeps its own keyset cursor against
// its endpoint — and entries merge client-side newest-first. Entries older
// than the oldest loaded row of a stream that still has more pages stay
// hidden until `loadOlder` fills the gap, so the merged order never shows
// holes that later pages would have to backfill mid-list.

import type { MaybeRefOrGetter } from 'vue'
import type { RecordsAttachmentValue } from '#records'

/** A comment as served by /api/records/entries/:type/:id/comments. */
export interface RecordsCommentItem {
  id: string
  authorId: string | null
  authorName: string
  /** The author's avatar image; null shows their initials. */
  authorAvatarUrl: string | null
  /** Markdown, like a rich text field's value. */
  body: string
  createdAt: string
  editedAt: string | null
  /** Name of the connected app the comment came through; null for the web. */
  viaClient: string | null
  /** The files the body shows as images. */
  images: RecordsAttachmentValue[]
}

/** An activity row as served by /api/records/entries/:type/:id/activity. */
export interface RecordsActivityItem {
  id: string
  action: string
  fieldKey: string | null
  oldValue: unknown
  newValue: unknown
  note: string | null
  actorUserId: string | null
  actorName: string
  /** Name of the connected app the change came through; null for the web. */
  viaClient: string | null
  createdAt: string
}

export type RecordsTimelineEntry
  = | { kind: 'comment', id: string, createdAt: string, comment: RecordsCommentItem }
    | { kind: 'activity', id: string, createdAt: string, activity: RecordsActivityItem }

interface TimelinePage<T> {
  items: T[]
  nextCursor: string | null
}

const PAGE_SIZE = 30

export function useRecordsTimeline(typeKey: MaybeRefOrGetter<string>, recordId: MaybeRefOrGetter<string>) {
  const comments = ref<RecordsCommentItem[]>([])
  const activity = ref<RecordsActivityItem[]>([])
  const commentsCursor = ref<string | null>(null)
  const activityCursor = ref<string | null>(null)
  const pending = ref(false)
  const error = ref<string | null>(null)

  // Bumped on every reset so in-flight responses for a previous record drop.
  let epoch = 0
  let loadedFor = ''

  const baseUrl = () => `/api/records/entries/${toValue(typeKey)}/${toValue(recordId)}`

  function fetchComments(before?: string | null): Promise<TimelinePage<RecordsCommentItem>> {
    return $fetch<TimelinePage<RecordsCommentItem>>(`${baseUrl()}/comments`, {
      query: { limit: PAGE_SIZE, ...(before ? { before } : {}) }
    })
  }

  function fetchActivity(before?: string | null): Promise<TimelinePage<RecordsActivityItem>> {
    return $fetch<TimelinePage<RecordsActivityItem>>(`${baseUrl()}/activity`, {
      query: { limit: PAGE_SIZE, ...(before ? { before } : {}) }
    })
  }

  /**
   * Fetches both streams' first pages. Reloading the same record keeps the
   * shown entries until the new pages arrive, so the timeline doesn't flicker.
   */
  async function refresh(): Promise<void> {
    if (!toValue(typeKey) || !toValue(recordId)) return
    const requestEpoch = ++epoch
    const key = `${toValue(typeKey)}:${toValue(recordId)}`
    if (key !== loadedFor) {
      comments.value = []
      activity.value = []
      commentsCursor.value = null
      activityCursor.value = null
      loadedFor = key
    }
    pending.value = true
    try {
      const [commentPage, activityPage] = await Promise.all([fetchComments(), fetchActivity()])
      if (requestEpoch !== epoch) return
      comments.value = commentPage.items
      commentsCursor.value = commentPage.nextCursor
      activity.value = activityPage.items
      activityCursor.value = activityPage.nextCursor
      error.value = null
    } catch (err) {
      if (requestEpoch === epoch) error.value = recordsErrorMessage(err, 'Failed to load activity')
    } finally {
      if (requestEpoch === epoch) pending.value = false
    }
  }

  /** Fetches the next page of every stream that still has one. */
  async function loadOlder(): Promise<void> {
    if (pending.value) return
    const requestEpoch = epoch
    const tasks: Promise<void>[] = []
    if (commentsCursor.value) {
      tasks.push(fetchComments(commentsCursor.value).then((page) => {
        if (requestEpoch !== epoch) return
        comments.value = [...comments.value, ...page.items]
        commentsCursor.value = page.nextCursor
      }))
    }
    if (activityCursor.value) {
      tasks.push(fetchActivity(activityCursor.value).then((page) => {
        if (requestEpoch !== epoch) return
        activity.value = [...activity.value, ...page.items]
        activityCursor.value = page.nextCursor
      }))
    }
    if (tasks.length === 0) return
    pending.value = true
    try {
      await Promise.all(tasks)
      if (requestEpoch === epoch) error.value = null
    } catch (err) {
      if (requestEpoch === epoch) error.value = recordsErrorMessage(err, 'Failed to load older activity')
    } finally {
      if (requestEpoch === epoch) pending.value = false
    }
  }

  // Frontier cut: each stream is only complete down to its oldest loaded
  // row. Streams arrive newest-first, so that row is the last element. Null
  // when both streams are fully loaded.
  const frontier = computed<string | null>(() => {
    const frontiers: string[] = []
    const oldestComment = comments.value[comments.value.length - 1]
    if (commentsCursor.value && oldestComment) frontiers.push(oldestComment.createdAt)
    const oldestActivity = activity.value[activity.value.length - 1]
    if (activityCursor.value && oldestActivity) frontiers.push(oldestActivity.createdAt)
    if (frontiers.length === 0) return null
    return frontiers.reduce((a, b) => (a > b ? a : b))
  })

  const entries = computed<RecordsTimelineEntry[]>(() => {
    const merged: RecordsTimelineEntry[] = [
      ...comments.value.map(c => ({ kind: 'comment' as const, id: `comment:${c.id}`, createdAt: c.createdAt, comment: c })),
      ...activity.value.map(a => ({ kind: 'activity' as const, id: `activity:${a.id}`, createdAt: a.createdAt, activity: a }))
    ]
    // ISO timestamps compare correctly as strings; ties break on id so the
    // order is stable across reloads.
    merged.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id))
    const cut = frontier.value
    return cut ? merged.filter(e => e.createdAt >= cut) : merged
  })

  const hasMore = computed(() => commentsCursor.value !== null || activityCursor.value !== null)

  /** Posts a comment and prepends it to the stream. Throws on failure. */
  async function post(body: string): Promise<RecordsCommentItem> {
    const created = await $fetch<RecordsCommentItem>(`${baseUrl()}/comments`, {
      method: 'POST',
      body: { body }
    })
    comments.value = [created, ...comments.value]
    return created
  }

  /** Edits a comment in place. Throws on failure (list stays unchanged). */
  async function editComment(id: string, body: string): Promise<RecordsCommentItem> {
    const updated = await $fetch<RecordsCommentItem>(`/api/records/comments/${id}`, {
      method: 'PATCH',
      body: { body }
    })
    comments.value = comments.value.map(c => (c.id === id ? updated : c))
    return updated
  }

  /** Deletes a comment and removes it from the stream. Throws on failure. */
  async function removeComment(id: string): Promise<void> {
    await $fetch(`/api/records/comments/${id}`, { method: 'DELETE' })
    comments.value = comments.value.filter(c => c.id !== id)
  }

  watch(
    () => [toValue(typeKey), toValue(recordId)],
    () => {
      refresh()
    },
    { immediate: true }
  )

  return { entries, frontier, hasMore, pending, error, loadOlder, post, editComment, removeComment, refresh }
}
