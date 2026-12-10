<script setup lang="ts">
// One project's feedback. Inbox (the default) is a table of its items with
// Open (New) / Pending / In progress / Closed tabs, search, and type and assignee filters; Board
// is the project's built-in board from the views layer, with the statuses as
// columns. The view and tab ride in the URL (?view=board, ?tab=pending), so
// both can be linked to and Back returns to them.
import type { FeedbackBoardUser, FeedbackInboxPage, FeedbackProject } from '../../../utils/feedback-types'
import { FEEDBACK_TYPES } from '../../../utils/feedback-types'
import { rememberFeedbackProject, useFeedbackProjects } from '../../../composables/useFeedbackProjects'

definePageMeta({ middleware: 'auth' })

const route = useRoute()
const router = useRouter()
const toast = useToast()
const { hasPermission } = usePermissions()
const { projects, loaded, ensure, refresh: refreshProjects, upsert, remove } = useFeedbackProjects()

const projectId = computed(() => String(route.params.id ?? ''))
const project = computed(() => projects.value.find(p => p.id === projectId.value) ?? null)
const canManage = computed(() => hasPermission('feedback.write'))
const canCreate = computed(() => hasPermission('feedback.create'))

const view = computed<'inbox' | 'board'>(() => route.query.view === 'board' ? 'board' : 'inbox')
const tab = computed<'open' | 'pending' | 'in_progress' | 'closed'>(() => {
  const t = route.query.tab
  return t === 'pending' || t === 'in_progress' || t === 'closed' ? t : 'open'
})

function setQuery(patch: Record<string, string | undefined>) {
  router.replace({ query: { ...route.query, ...patch } })
}

const search = ref(typeof route.query.q === 'string' ? route.query.q : '')
const typeFilter = ref<string | undefined>(typeof route.query.type === 'string' ? route.query.type : undefined)
const assigneeFilter = ref<string | undefined>(typeof route.query.assignee === 'string' ? route.query.assignee : undefined)
const debouncedSearch = ref(search.value)
let searchTimer: ReturnType<typeof setTimeout> | undefined
watch(search, (q) => {
  clearTimeout(searchTimer)
  searchTimer = setTimeout(() => {
    debouncedSearch.value = q
  }, 250)
})

watch([debouncedSearch, typeFilter, assigneeFilter], ([q, type, assignee]) => {
  setQuery({ q: q || undefined, type: type || undefined, assignee: assignee || undefined })
})

const typeItems = Object.entries(FEEDBACK_TYPES).map(([value, t]) => ({ value, label: t.label }))
const newTypeItems = typeItems.filter(t => t.value === 'bug' || t.value === 'idea')
const users = ref<FeedbackBoardUser[]>([])
const assigneeItems = computed(() => [
  { value: 'me', label: 'Assigned to me' },
  { value: 'none', label: 'Unassigned' },
  ...users.value.map(u => ({ value: u.id, label: u.display_name || 'Unnamed user' }))
])

const page = ref<FeedbackInboxPage | null>(null)
const loading = ref(false)
const loadingMore = ref(false)
const error = ref<string | null>(null)
let epoch = 0

// A quiet refresh reloads as many rows as are shown, and waits while "Show
// more" is loading. Rows from "Show more" that an earlier page already holds
// (an item that moved up since) are dropped.
async function load(opts: { quiet?: boolean, more?: boolean } = {}) {
  if (!projectId.value || view.value !== 'inbox') return
  if (opts.quiet && loadingMore.value) return
  const mine = opts.more ? epoch : ++epoch
  if (opts.more) loadingMore.value = true
  else if (!opts.quiet) loading.value = true
  const shown = page.value?.items.length ?? 0
  try {
    const res = await $fetch<FeedbackInboxPage>(`/api/feedback/projects/${projectId.value}/items`, {
      query: {
        tab: tab.value,
        q: debouncedSearch.value || undefined,
        type: typeFilter.value,
        assignee: assigneeFilter.value,
        offset: opts.more ? shown : 0,
        ...(opts.quiet && shown > 100 ? { limit: Math.min(shown, 200) } : {})
      }
    })
    if (mine !== epoch) return
    if (opts.more && page.value) {
      const have = new Set(page.value.items.map(i => i.id))
      page.value = { ...res, items: [...page.value.items, ...res.items.filter(i => !have.has(i.id))] }
    } else {
      page.value = res
    }
    error.value = null
  } catch (e: any) {
    if (mine !== epoch) return
    if (e?.statusCode === 404) {
      error.value = 'This project doesn\'t exist, or it\'s limited to teams you\'re not on.'
      page.value = null
    } else if (!opts.quiet) {
      error.value = e?.data?.statusMessage || e?.message || 'Failed to load feedback'
    }
  } finally {
    if (opts.more) loadingMore.value = false
    else if (mine === epoch) loading.value = false
  }
}

watch(() => [projectId.value, view.value, tab.value, route.query.q, route.query.type, route.query.assignee], () => {
  load()
}, { immediate: true })

watch(projectId, (id) => {
  if (!id) return
  rememberFeedbackProject(id)
  $fetch<{ users: FeedbackBoardUser[] }>('/api/feedback/assignees', { query: { project_id: id } })
    .then((res) => {
      if (id === projectId.value) users.value = res.users
    })
    .catch(() => {})
}, { immediate: true })

// New feedback and answers arrive while the page is open: refresh every 30
// seconds while the tab is visible, and on coming back to it.
function refreshQuietly() {
  if (document.visibilityState !== 'visible') return
  load({ quiet: true })
  refreshProjects()
}
let pollTimer: ReturnType<typeof setInterval> | undefined
onMounted(() => {
  ensure()
  pollTimer = setInterval(refreshQuietly, 30_000)
  document.addEventListener('visibilitychange', refreshQuietly)
})
onBeforeUnmount(() => {
  clearInterval(pollTimer)
  clearTimeout(searchTimer)
  document.removeEventListener('visibilitychange', refreshQuietly)
})

const filtersActive = computed(() => !!(debouncedSearch.value || typeFilter.value || assigneeFilter.value))
function clearFilters() {
  search.value = ''
  typeFilter.value = undefined
  assigneeFilter.value = undefined
}

const tabs = computed(() => [
  { value: 'open', label: 'Open', count: page.value?.counts.open },
  { value: 'pending', label: 'Pending', count: page.value?.counts.pending },
  { value: 'in_progress', label: 'In progress', count: page.value?.counts.in_progress },
  { value: 'closed', label: 'Closed', count: page.value?.counts.closed }
])

const emptyText = computed(() => {
  if (filtersActive.value) return 'Nothing matches these filters.'
  if (tab.value === 'pending') return 'Nothing is waiting on a reply.'
  if (tab.value === 'in_progress') return 'Nothing is in progress. Items moved to Discuss, Todo or Doing show here.'
  if (tab.value === 'closed') return 'Nothing has been closed yet.'
  return 'No new feedback. New feedback from the widget lands here.'
})

// ---- project and app settings ----
const sidebarOpen = ref(false)
const projectModalOpen = ref(false)
const editingProject = ref<FeedbackProject | null>(null)
const settingsOpen = ref(false)

function openNewProject() {
  editingProject.value = null
  projectModalOpen.value = true
}
function openProjectSettings() {
  editingProject.value = project.value
  projectModalOpen.value = true
}
function onProjectSaved(p: FeedbackProject) {
  upsert(p)
  if (!editingProject.value) router.push(`/feedback/projects/${p.id}`)
}
function onProjectDeleted(id: string) {
  remove(id)
  router.replace('/feedback')
}

// ---- new item ----
const newOpen = ref(false)
const newForm = ref({ title: '', type: 'bug', details: '' })
const newBusy = ref(false)
function openNew() {
  newForm.value = { title: '', type: 'bug', details: '' }
  newOpen.value = true
}
async function createItem() {
  if (!newForm.value.title.trim()) return
  newBusy.value = true
  try {
    const res = await $fetch<{ id: string }>('/api/feedback/items', {
      method: 'POST',
      body: {
        projectId: projectId.value,
        title: newForm.value.title.trim(),
        type: newForm.value.type,
        ...(newForm.value.details.trim() ? { details: newForm.value.details.trim() } : {})
      }
    })
    newOpen.value = false
    await router.push(`/feedback/items/${res.id}`)
  } catch (e: any) {
    toast.add({ title: 'Couldn\'t add it', description: e?.data?.statusMessage, color: 'error' })
  } finally {
    newBusy.value = false
  }
}

useHead({ title: () => project.value?.name ?? 'Feedback' })
</script>

<template>
  <div class="flex h-[calc(100vh-57px)] min-h-0 -mx-4 sm:-mx-6 lg:-mx-8 -my-6 lg:-my-8">
    <FeedbackSidebar
      v-model:open="sidebarOpen"
      :projects="projects"
      :selected-id="projectId"
      :can-manage="canManage"
      @add-project="openNewProject"
      @settings="settingsOpen = true"
    />

    <section class="flex-1 flex flex-col min-w-0 overflow-hidden">
      <header class="shrink-0 flex flex-wrap items-center gap-x-3 gap-y-2 px-4 sm:px-6 pt-4">
        <div class="flex items-center gap-2 min-w-0 w-full sm:w-auto sm:flex-1">
          <UButton
            class="lg:hidden -ml-2"
            icon="i-lucide-menu"
            variant="ghost"
            color="neutral"
            aria-label="Projects"
            @click="sidebarOpen = true"
          />
          <h1 class="text-xl font-semibold text-(--ui-text-highlighted) truncate min-w-0">
            {{ project?.name ?? (loaded ? 'Project' : '') }}
          </h1>
        </div>
        <div
          class="inline-flex rounded-md border border-(--ui-border) p-0.5"
          role="tablist"
          aria-label="Show as"
        >
          <UButton
            role="tab"
            :aria-selected="view === 'inbox'"
            size="sm"
            icon="i-lucide-inbox"
            :color="view === 'inbox' ? 'primary' : 'neutral'"
            :variant="view === 'inbox' ? 'soft' : 'ghost'"
            @click="setQuery({ view: undefined, card: undefined })"
          >
            Inbox
          </UButton>
          <UButton
            role="tab"
            :aria-selected="view === 'board'"
            size="sm"
            icon="i-lucide-kanban"
            :color="view === 'board' ? 'primary' : 'neutral'"
            :variant="view === 'board' ? 'soft' : 'ghost'"
            @click="setQuery({ view: 'board' })"
          >
            Board
          </UButton>
        </div>
        <UButton
          v-if="canCreate"
          icon="i-lucide-plus"
          size="sm"
          variant="outline"
          color="neutral"
          @click="openNew"
        >
          Add
        </UButton>
        <UButton
          v-if="canManage && project"
          icon="i-lucide-settings"
          size="sm"
          variant="ghost"
          color="neutral"
          aria-label="Project settings"
          @click="openProjectSettings"
        />
      </header>

      <template v-if="view === 'inbox'">
        <div class="shrink-0 flex flex-wrap items-end gap-x-3 gap-y-2 px-4 sm:px-6 mt-2 border-b border-(--ui-border)">
          <nav
            class="flex gap-1 -mb-px"
            aria-label="Inbox tabs"
          >
            <NuxtLink
              v-for="t in tabs"
              :key="t.value"
              :to="{ query: { ...route.query, tab: t.value === 'open' ? undefined : t.value } }"
              replace
              class="flex items-center gap-2 px-3 py-2 text-sm font-medium border-b-2 transition-colors"
              :class="tab === t.value
                ? 'border-(--ui-primary) text-(--ui-text-highlighted)'
                : 'border-transparent text-(--ui-text-muted) hover:text-(--ui-text)'"
              :aria-current="tab === t.value ? 'page' : undefined"
            >
              {{ t.label }}
              <span
                v-if="t.count !== undefined"
                class="text-xs font-semibold px-1.5 rounded-full bg-(--ui-bg-elevated) text-(--ui-text-muted)"
              >{{ t.count }}</span>
            </NuxtLink>
          </nav>
          <div class="flex flex-wrap items-center gap-2 ml-auto pb-2">
            <UInput
              v-model="search"
              icon="i-lucide-search"
              placeholder="Search feedback or people…"
              size="sm"
              class="w-56"
              aria-label="Search feedback"
            />
            <USelect
              v-model="typeFilter"
              :items="typeItems"
              placeholder="Type"
              size="sm"
              class="w-28"
              aria-label="Filter by type"
            />
            <USelect
              v-model="assigneeFilter"
              :items="assigneeItems"
              placeholder="Assignee"
              size="sm"
              class="w-40"
              aria-label="Filter by assignee"
            />
            <UButton
              v-if="filtersActive"
              icon="i-lucide-x"
              size="sm"
              variant="ghost"
              color="neutral"
              @click="clearFilters"
            >
              Clear
            </UButton>
          </div>
        </div>

        <div class="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4">
          <UAlert
            v-if="error"
            color="error"
            :title="error"
            class="mb-4"
          />
          <div
            v-if="loading && !page"
            class="grid place-items-center py-16 text-(--ui-text-muted)"
          >
            <UIcon
              name="i-lucide-loader-circle"
              class="size-6 animate-spin"
            />
          </div>
          <UCard
            v-else-if="page"
            :ui="{ body: 'p-0 sm:p-0' }"
            class="transition-opacity"
            :class="loading ? 'opacity-60' : ''"
            :aria-busy="loading"
          >
            <FeedbackInboxTable
              v-if="page.items.length > 0"
              :items="page.items"
            />
            <p
              v-else
              class="px-6 py-12 text-center text-sm text-(--ui-text-muted)"
            >
              {{ emptyText }}
            </p>
            <template
              v-if="page.hasMore"
              #footer
            >
              <div class="flex justify-center">
                <UButton
                  variant="ghost"
                  color="neutral"
                  size="sm"
                  :loading="loadingMore"
                  :disabled="loading"
                  @click="load({ more: true })"
                >
                  Show more
                </UButton>
              </div>
            </template>
          </UCard>
        </div>
      </template>

      <div
        v-else
        class="flex-1 min-h-0 flex flex-col px-4 sm:px-6 py-4"
      >
        <ViewsViewPanel
          :key="projectId"
          :view-id="`builtin.feedback-board.${projectId}`"
          embedded
          card-in-url
          class="flex-1 min-h-0"
        />
      </div>
    </section>

    <FeedbackProjectModal
      v-model:open="projectModalOpen"
      :project="editingProject"
      @saved="onProjectSaved"
      @deleted="onProjectDeleted"
    />
    <FeedbackSettingsModal v-model:open="settingsOpen" />

    <UModal
      v-model:open="newOpen"
      title="Add to this project"
    >
      <template #body>
        <form
          id="feedback-new-item"
          class="space-y-5"
          @submit.prevent="createItem"
        >
          <UFormField
            label="Title"
            required
          >
            <UInput
              v-model="newForm.title"
              placeholder="What needs doing or deciding?"
              autofocus
              class="w-full"
            />
          </UFormField>
          <UFormField label="Type">
            <URadioGroup
              v-model="newForm.type"
              :items="newTypeItems"
              orientation="horizontal"
            />
          </UFormField>
          <UFormField :label="newForm.type === 'idea' ? 'The idea' : 'The problem'">
            <UTextarea
              v-model="newForm.details"
              :rows="4"
              autoresize
              :maxrows="12"
              class="w-full"
            />
          </UFormField>
        </form>
      </template>
      <template #footer>
        <div class="flex justify-end gap-2 w-full">
          <UButton
            color="neutral"
            variant="ghost"
            @click="newOpen = false"
          >
            Cancel
          </UButton>
          <UButton
            type="submit"
            form="feedback-new-item"
            :loading="newBusy"
            :disabled="!newForm.title.trim()"
          >
            Add
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
