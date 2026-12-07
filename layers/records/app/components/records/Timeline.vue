<script setup lang="ts">
// Merged activity + comment timeline for one record: composer pinned on top
// (only when the caller can edit the record — commenting is a write), newest
// entries first, one "Load older" control that pages both streams. Field
// settings resolve activity field labels and value formatting; the user
// directory resolves user_select ids inside old/new snapshots. Other layers
// add entry streams (registerRecordsTimelineSource), composer tabs beside the
// comment box (registerRecordsComposerMode), and mark a type's comments as
// internal notes (registerRecordsInternalComments). A type registered with
// registerRecordsConversation reads as a conversation: oldest first, cards on
// a line, the composer at the end with a switch between its tabs that
// remembers the last one used on each record. Field changes are one line each
// in both forms.
import { getRecordsComposerModes, getRecordsConversation, getRecordsInternalComments, getRecordsTimelineSources, type RecordsTimelineSource } from '#records'
import type { RecordsFieldSetting } from '../../utils/field-kinds'
import type { RecordsTimelineEntry } from '../../composables/useRecordsTimeline'

const props = defineProps<{
  typeKey: string
  recordId: string
  /** False hides the composer. */
  canComment: boolean
}>()

const emit = defineEmits<{
  /** A composer mode wrote to the record through its own route. */
  changed: []
}>()

const toast = useToast()
const { user } = useAuth()
const { getFields } = useRecordsTypes()
const { ensureUsers } = useRecordsUsers()

const { entries: kernelEntries, frontier, hasMore, pending, error, loadOlder, post, editComment, removeComment, refresh: refreshKernel } = useRecordsTimeline(
  () => props.typeKey,
  () => props.recordId
)

const sources = computed(() => getRecordsTimelineSources(props.typeKey))
const modes = computed(() => getRecordsComposerModes(props.typeKey))
const internal = computed(() => getRecordsInternalComments(props.typeKey))
const conversation = computed(() => getRecordsConversation(props.typeKey))

type SourceEntry = { kind: 'source', id: string, createdAt: string, source: RecordsTimelineSource, data: unknown }
type Entry = RecordsTimelineEntry | SourceEntry

const sourceEntries = ref<SourceEntry[]>([])
const sourceError = ref<string | null>(null)
let sourceEpoch = 0

async function loadSources() {
  const epoch = ++sourceEpoch
  const list = sources.value
  if (list.length === 0) {
    sourceEntries.value = []
    return
  }
  const args = { recordType: props.typeKey, recordId: props.recordId }
  // A source that fails leaves the others' entries in place.
  const results = await Promise.allSettled(list.map(async source =>
    (await source.load(args)).map(e => ({ kind: 'source' as const, id: `${source.id}:${e.id}`, createdAt: e.createdAt, source, data: e.data }))))
  if (epoch !== sourceEpoch) return
  sourceEntries.value = results.flatMap(r => r.status === 'fulfilled' ? r.value : [])
  const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected')
  sourceError.value = failed ? recordsErrorMessage(failed.reason, 'Failed to load the timeline') : null
}

watch(() => [props.typeKey, props.recordId], () => {
  sourceEntries.value = []
  loadSources()
}, { immediate: true })

// Newest first; at the same moment a field change sorts as later than what
// caused it (a message that set a status), so read oldest first the cause
// comes first. Ties after that break on id, so the order holds across loads.
function newestFirst(a: Entry, b: Entry): number {
  const isActivity = (e: Entry) => (e.kind === 'activity' ? 1 : 0)
  return b.createdAt.localeCompare(a.createdAt) || isActivity(b) - isActivity(a) || b.id.localeCompare(a.id)
}

// Source streams load whole, so they show down to the kernel streams' frontier.
const entries = computed<Entry[]>(() => {
  if (sourceEntries.value.length === 0) return kernelEntries.value
  const cut = frontier.value
  const extra = cut ? sourceEntries.value.filter(e => e.createdAt >= cut) : sourceEntries.value
  return [...kernelEntries.value, ...extra]
    .sort(newestFirst)
})

// A conversation reads oldest first and may leave out the "created" row.
const shownEntries = computed<Entry[]>(() => {
  const conv = conversation.value
  if (!conv) return entries.value
  const list = conv.hideCreated
    ? entries.value.filter(e => !(e.kind === 'activity' && e.activity.action === 'created'))
    : entries.value
  return [...list].sort(newestFirst).reverse()
})

// Outside a conversation the timeline shows comments and other apps' entries;
// the record's own changes appear once the reader asks for them, and the
// choice is remembered in this browser.
const CHANGES_KEY = 'records-timeline-show-changes'
const showChanges = ref(false)
onMounted(() => {
  try {
    showChanges.value = localStorage.getItem(CHANGES_KEY) === '1'
  } catch { /* private mode */ }
})
function toggleChanges() {
  showChanges.value = !showChanges.value
  try {
    if (showChanges.value) localStorage.setItem(CHANGES_KEY, '1')
    else localStorage.removeItem(CHANGES_KEY)
  } catch { /* private mode */ }
}
const listedEntries = computed<Entry[]>(() =>
  showChanges.value ? entries.value : entries.value.filter(e => e.kind !== 'activity'))

// Changes read as one line each, and a run of them shares one block of the list.
type ListBlock = { id: string, changes: Extract<Entry, { kind: 'activity' }>[] } | { id: string, entry: Exclude<Entry, { kind: 'activity' }> }
const listBlocks = computed<ListBlock[]>(() => {
  const out: ListBlock[] = []
  for (const entry of listedEntries.value) {
    if (entry.kind !== 'activity') {
      out.push({ id: entry.id, entry })
      continue
    }
    const last = out[out.length - 1]
    if (last && 'changes' in last) last.changes.push(entry)
    else out.push({ id: entry.id, changes: [entry] })
  }
  return out
})

async function refresh() {
  await Promise.all([refreshKernel(), loadSources()])
}

// A mode's write may change the record itself (a feedback message moving it
// to Pending), so the detail view reloads it too.
function onModeSent() {
  refresh()
  emit('changed')
}

// The detail page re-pulls the timeline after actions that append activity
// rows (field patches, channel/consent changes, shares).
defineExpose({ refresh })

// Composer tabs: each registered mode, then the comment box.
const COMMENT_TAB = '__comment__'
const tab = ref<string>(COMMENT_TAB)
const tabMemoryKey = () => `records-composer-tab:${props.recordId}`
watch(() => [props.typeKey, props.recordId], () => {
  let remembered: string | null = null
  if (conversation.value) {
    try {
      remembered = localStorage.getItem(tabMemoryKey())
    } catch { /* private mode */ }
  }
  const known = [...modes.value.map(m => m.id), COMMENT_TAB]
  tab.value = remembered && known.includes(remembered) ? remembered : (modes.value[0]?.id ?? COMMENT_TAB)
}, { immediate: true })
watch(tab, (t) => {
  if (!conversation.value) return
  try {
    localStorage.setItem(tabMemoryKey(), t)
  } catch { /* private mode */ }
})
const activeMode = computed(() => modes.value.find(m => m.id === tab.value) ?? null)
const tabs = computed(() => [
  ...modes.value.map(m => ({ id: m.id, label: m.label, icon: m.icon })),
  ...(props.canComment
    ? [{ id: COMMENT_TAB, label: internal.value?.label ?? 'Comment', icon: internal.value ? 'i-lucide-lock' : 'i-lucide-message-square' }]
    : [])
])

onMounted(() => {
  ensureUsers().catch(() => {
    // Formatters fall back to raw user ids.
  })
})

const fields = ref<RecordsFieldSetting[]>([])
watch(() => props.typeKey, async (key) => {
  fields.value = []
  if (!key) return
  try {
    const res = await getFields(key)
    if (key === props.typeKey) fields.value = res.fields
  } catch {
    // Activity entries fall back to raw field keys.
  }
}, { immediate: true })

const currentUserId = computed(() => (user.value as { id?: string } | null)?.id ?? null)
const commentImageUrl = computed(() => `/api/records/entries/${props.typeKey}/${props.recordId}/images`)

async function submitComment(body: string, close: boolean) {
  await post(body)
  const option = internal.value?.closeOption
  if (!close || !option) return
  try {
    await $fetch(`/api/records/entries/${props.typeKey}/${props.recordId}`, {
      method: 'PATCH',
      body: { fields: { status: option.status } }
    })
  } catch (err) {
    toast.add({
      title: 'The note was added, but the status didn\'t change',
      description: recordsErrorMessage(err, 'Failed to change the status'),
      color: 'error'
    })
  }
  onModeSent()
}

async function onEditComment(id: string, body: string) {
  try {
    await editComment(id, body)
  } catch (err) {
    toast.add({
      title: 'Edit failed',
      description: recordsErrorMessage(err, 'Failed to edit comment'),
      color: 'error'
    })
  }
}

async function onRemoveComment(id: string) {
  try {
    await removeComment(id)
  } catch (err) {
    toast.add({
      title: 'Delete failed',
      description: recordsErrorMessage(err, 'Failed to delete comment'),
      color: 'error'
    })
  }
}
</script>

<template>
  <section
    v-if="conversation"
    class="space-y-2"
  >
    <h2 class="text-xs font-semibold uppercase tracking-wide text-(--ui-text-muted) px-1">
      {{ conversation.heading }}
    </h2>

    <div
      v-if="hasMore"
      class="flex justify-center"
    >
      <UButton
        color="neutral"
        variant="ghost"
        size="xs"
        icon="i-lucide-history"
        :loading="pending"
        @click="loadOlder"
      >
        Load older
      </UButton>
    </div>

    <UAlert
      v-if="error || sourceError"
      color="error"
      :title="(error || sourceError)!"
    />

    <div
      v-if="pending && shownEntries.length === 0"
      class="grid place-items-center py-8 text-(--ui-text-muted)"
    >
      <UIcon
        name="i-lucide-loader-circle"
        class="size-5 animate-spin"
      />
    </div>

    <ol
      v-if="shownEntries.length > 0"
      class="relative before:absolute before:left-[15px] before:top-4 before:bottom-4 before:w-0.5 before:bg-(--ui-border)"
    >
      <li
        v-for="entry in shownEntries"
        :key="entry.id"
      >
        <RecordsCommentBubble
          v-if="entry.kind === 'comment'"
          card
          :comment="entry.comment"
          :own="entry.comment.authorId !== null && entry.comment.authorId === currentUserId"
          :image-upload-url="commentImageUrl"
          :internal-label="internal?.label"
          @save="onEditComment(entry.comment.id, $event)"
          @remove="onRemoveComment(entry.comment.id)"
        />
        <component
          :is="entry.source.component"
          v-else-if="entry.kind === 'source'"
          :entry="entry.data"
          :record-id="recordId"
          :record-type="typeKey"
          @changed="onModeSent"
        />
        <RecordsActivityEntry
          v-else
          :activity="entry.activity"
          :fields="fields"
        />
      </li>
    </ol>

    <div
      v-if="tabs.length > 0"
      class="rounded-lg border bg-(--ui-bg) mt-3 transition-colors"
      :class="tab === COMMENT_TAB && internal
        ? 'border-amber-300 dark:border-amber-700 bg-amber-50/60 dark:bg-amber-950/30'
        : 'border-(--ui-border) focus-within:border-(--ui-primary)'"
    >
      <div
        v-if="tabs.length > 1"
        class="flex flex-wrap gap-1 px-2 pt-2"
        role="tablist"
      >
        <UButton
          v-for="t in tabs"
          :key="t.id"
          role="tab"
          :aria-selected="tab === t.id"
          :icon="t.icon"
          size="sm"
          :color="tab === t.id ? (t.id === COMMENT_TAB && internal ? 'warning' : 'primary') : 'neutral'"
          :variant="tab === t.id ? 'soft' : 'ghost'"
          @click="tab = t.id"
        >
          {{ t.label }}
        </UButton>
      </div>
      <!-- Every tab stays mounted, so a draft survives switching between them. -->
      <component
        :is="mode.component"
        v-for="mode in modes"
        v-show="tab === mode.id"
        :key="mode.id"
        :record-id="recordId"
        :record-type="typeKey"
        @sent="onModeSent"
        @activate="tab = mode.id"
      />
      <div
        v-if="canComment"
        v-show="tab === COMMENT_TAB"
        class="p-2"
      >
        <RecordsCommentComposer
          :submit="submitComment"
          :image-upload-url="commentImageUrl"
          :placeholder="internal ? `Write an ${internal.label.toLowerCase()}… only your team sees it` : undefined"
          :submit-label="internal ? `Add ${internal.label.toLowerCase().replace(/^internal /, '')}` : undefined"
          :tone="internal ? 'warning' : undefined"
          :hint="internal ? '⌘↵ adds it · only your team sees it' : undefined"
          :option="internal?.closeOption?.label"
        />
      </div>
    </div>
  </section>
  <section
    v-else
    class="space-y-2"
  >
    <div class="flex items-center justify-between gap-2 px-1">
      <h2 class="text-xs font-semibold uppercase tracking-wide text-(--ui-text-muted)">
        {{ showChanges ? 'Activity' : 'Comments' }}
      </h2>
      <UButton
        color="neutral"
        variant="ghost"
        size="xs"
        icon="i-lucide-history"
        :aria-pressed="showChanges"
        @click="toggleChanges"
      >
        {{ showChanges ? 'Hide changes' : 'Show changes' }}
      </UButton>
    </div>

    <div
      v-if="tabs.length > 1"
      class="flex flex-wrap gap-1"
      role="tablist"
    >
      <UButton
        v-for="t in tabs"
        :key="t.id"
        role="tab"
        :aria-selected="tab === t.id"
        :icon="t.icon"
        size="sm"
        :color="tab === t.id ? 'primary' : 'neutral'"
        :variant="tab === t.id ? 'soft' : 'ghost'"
        @click="tab = t.id"
      >
        {{ t.label }}
      </UButton>
    </div>

    <component
      :is="activeMode.component"
      v-if="activeMode"
      :record-id="recordId"
      :record-type="typeKey"
      @sent="onModeSent"
    />
    <RecordsCommentComposer
      v-else-if="canComment"
      :submit="submitComment"
      :image-upload-url="commentImageUrl"
      :placeholder="internal ? `Write an ${internal.label.toLowerCase()}… only your team sees it` : undefined"
      :submit-label="internal ? 'Add note' : undefined"
    />

    <UAlert
      v-if="error || sourceError"
      color="error"
      :title="(error || sourceError)!"
    />

    <div
      v-if="pending && entries.length === 0"
      class="grid place-items-center py-8 text-(--ui-text-muted)"
    >
      <UIcon
        name="i-lucide-loader-circle"
        class="size-5 animate-spin"
      />
    </div>

    <p
      v-else-if="listedEntries.length === 0 && !error"
      class="text-sm text-(--ui-text-muted) px-1 py-2"
    >
      {{ showChanges ? 'No activity yet.' : 'No comments yet.' }}
    </p>

    <div
      v-if="listedEntries.length > 0"
      class="border border-(--ui-border) rounded-lg divide-y divide-(--ui-border) bg-(--ui-bg)"
    >
      <template
        v-for="block in listBlocks"
        :key="block.id"
      >
        <div
          v-if="'changes' in block"
          class="px-4 py-1.5"
        >
          <RecordsActivityEntry
            v-for="change in block.changes"
            :key="change.id"
            :activity="change.activity"
            :fields="fields"
          />
        </div>
        <RecordsCommentBubble
          v-else-if="block.entry.kind === 'comment'"
          :comment="block.entry.comment"
          :own="block.entry.comment.authorId !== null && block.entry.comment.authorId === currentUserId"
          :image-upload-url="commentImageUrl"
          :internal-label="internal?.label"
          @save="onEditComment(block.entry.comment.id, $event)"
          @remove="onRemoveComment(block.entry.comment.id)"
        />
        <component
          :is="block.entry.source.component"
          v-else
          :entry="block.entry.data"
          :record-id="recordId"
          :record-type="typeKey"
          @changed="onModeSent"
        />
      </template>
    </div>

    <div
      v-if="hasMore"
      class="flex justify-center"
    >
      <UButton
        color="neutral"
        variant="ghost"
        size="xs"
        icon="i-lucide-history"
        :loading="pending"
        @click="loadOlder"
      >
        Load older
      </UButton>
    </div>
  </section>
</template>
