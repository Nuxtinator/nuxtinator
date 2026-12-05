<script setup lang="ts">
// One feedback item, full page: the records detail view (what the person
// sent, the conversation and internal notes in one timeline, the fields in
// the sidebar) beside the project list. A "Move to" menu changes the status in
// one step, with Undo. Opening the item marks its latest message read.
import { FEEDBACK_RECORD_TYPE } from '../../../utils/manifests/feedback'
import { FEEDBACK_STATUSES } from '../../../utils/feedback-types'
import { useFeedbackProjects } from '../../../composables/useFeedbackProjects'

definePageMeta({ middleware: 'auth' })

const route = useRoute()
const toast = useToast()
const { hasPermission } = usePermissions()
const { projects, ensure, refresh: refreshProjects } = useFeedbackProjects()

const recordId = computed(() => String(route.params.id ?? ''))
const { info, load } = useFeedbackItem(recordId)
const canEdit = computed(() => hasPermission('feedback.update'))

const detail = ref<{ refresh: () => Promise<void> } | null>(null)
const status = ref<string | null>(null)

async function loadStatus() {
  try {
    const rec = await $fetch<{ status: string | null }>(`/api/records/entries/${FEEDBACK_RECORD_TYPE}/${recordId.value}`)
    status.value = rec.status
  } catch {
    status.value = null
  }
}

watch(recordId, async (id) => {
  if (!id) return
  load(true)
  loadStatus()
  try {
    await $fetch(`/api/feedback/items/${id}/read`, { method: 'POST' })
    refreshProjects()
  } catch {
    // The item page shows why it can't open.
  }
}, { immediate: true })

onMounted(() => {
  ensure()
})

async function setStatus(next: string, opts: { undoOf?: string } = {}) {
  const before = status.value
  try {
    await $fetch(`/api/records/entries/${FEEDBACK_RECORD_TYPE}/${recordId.value}`, {
      method: 'PATCH',
      body: { fields: { status: next } }
    })
    status.value = next
    await detail.value?.refresh()
    refreshProjects()
    if (opts.undoOf !== undefined) return
    toast.add({
      title: `Moved to ${FEEDBACK_STATUSES[next]?.label ?? next}`,
      color: 'success',
      actions: before
        ? [{ label: 'Undo', color: 'neutral', variant: 'outline', onClick: () => { setStatus(before, { undoOf: next }) } }]
        : undefined
    })
    if (next === 'done') fireConfetti()
  } catch (e: any) {
    toast.add({ title: 'Couldn\'t change the status', description: e?.data?.statusMessage, color: 'error' })
  }
}

// The item as Markdown for an AI assistant. The clipboard write starts inside
// the click, as Safari requires, with the text arriving from the server.
async function copyForAi() {
  const text = $fetch<{ text: string }>(`/api/feedback/items/${recordId.value}/ai-context`).then(r => r.text)
  try {
    if (typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
      await navigator.clipboard.write([new ClipboardItem({ 'text/plain': text.then(t => new Blob([t], { type: 'text/plain' })) })])
    } else {
      await navigator.clipboard.writeText(await text)
    }
    toast.add({ title: 'Copied for AI', description: 'The item, its conversation and notes, ready to paste into an assistant.', icon: 'i-lucide-clipboard-check', color: 'success' })
  } catch (e: any) {
    toast.add({ title: 'Couldn\'t copy', description: e?.data?.statusMessage || 'The clipboard isn\'t available here.', color: 'error' })
  }
}

const moveItems = computed(() => [
  Object.entries(FEEDBACK_STATUSES)
    .filter(([key]) => key !== status.value)
    .map(([key, s]) => ({ label: s.label, onSelect: () => setStatus(key) }))
])

const projectId = computed(() => info.value?.projectId ?? null)
const backPath = computed(() => projectId.value ? `/feedback/projects/${projectId.value}` : '/feedback')
const backLabel = computed(() => projects.value.find(p => p.id === projectId.value)?.name ?? 'Feedback')

function onChanged() {
  loadStatus()
  refreshProjects()
}

function onDeleted() {
  refreshProjects()
}

const sidebarOpen = ref(false)
</script>

<template>
  <div class="flex h-[calc(100vh-57px)] min-h-0 -mx-4 sm:-mx-6 lg:-mx-8 -my-6 lg:-my-8">
    <FeedbackSidebar
      v-model:open="sidebarOpen"
      :projects="projects"
      :selected-id="projectId"
      :can-manage="false"
    />
    <section class="flex-1 min-w-0 overflow-y-auto">
      <div class="px-4 sm:px-6 py-4 sm:py-6">
        <UButton
          class="lg:hidden -ml-2 mb-2"
          icon="i-lucide-menu"
          variant="ghost"
          color="neutral"
          aria-label="Projects"
          @click="sidebarOpen = true"
        />
        <RecordsDetailView
          ref="detail"
          :type-key="FEEDBACK_RECORD_TYPE"
          :record-id="recordId"
          :back-to="backPath"
          :back-label="backLabel"
          timeline-first
          hide-status-badge
          text-in-sidebar
          @deleted="onDeleted"
          @changed="onChanged"
        >
          <template #actions>
            <UButton
              icon="i-lucide-clipboard"
              color="neutral"
              variant="outline"
              size="sm"
              @click="copyForAi"
            >
              Copy for AI
            </UButton>
            <UDropdownMenu
              v-if="canEdit"
              :items="moveItems"
            >
              <UButton
                icon="i-lucide-arrow-right-left"
                color="neutral"
                variant="outline"
                size="sm"
                trailing-icon="i-lucide-chevron-down"
              >
                Move to
              </UButton>
            </UDropdownMenu>
          </template>
        </RecordsDetailView>
      </div>
    </section>
  </div>
</template>
