<script setup lang="ts">
// Views landing: the views pinned for everyone in the org as panels (their
// records per status and what's due next), then every view the caller can
// open in one table, filtered by who it's for, beside the caller's starred
// views and favorite cards and boards. "Find a view" (or /) filters the table
// and the starred list. Lists sort by name, so a view stays where people
// left it.
import type { ViewSummary } from '../../utils/views-types'

definePageMeta({ middleware: 'auth' })

const { pending, error, refresh, items, builtIns } = useViewsList()
const { items: favorites, refresh: refreshFavorites } = useViewsFavorites()
const { shelf, refresh: refreshShelf, setPinOrder } = useViewsShelf()
const { types, ensureTypes } = useRecordsTypes()
const { user } = useAuth()
const route = useRoute()
const router = useRouter()

const loaded = ref(false)
onMounted(async () => {
  refreshFavorites().catch(() => {
    // The favorites stay as last loaded.
  })
  ensureTypes().catch(() => {
    // Rows fall back to the record type's key.
  })
  // The panels and the table appear together, so the table doesn't move once shown.
  await Promise.all([
    refresh(),
    refreshShelf().catch(() => {
      // Pins and stars stay as last loaded.
    })
  ])
  loaded.value = true
})

const myId = computed(() => (user.value as { id?: string } | null)?.id ?? null)
const all = computed<ViewSummary[]>(() => [...builtIns.value, ...items.value])
const byId = computed(() => new Map(all.value.map(v => [v.id, v])))

// --- find ------------------------------------------------------------------

const q = ref('')
const findInput = useTemplateRef<{ inputRef?: HTMLInputElement }>('findInput')
defineShortcuts({ '/': () => findInput.value?.inputRef?.focus() })

function typeLabel(key: string) {
  const t = types.value.find(t => t.key === key)
  return t?.labelSingular || t?.label || key
}

function matches(v: ViewSummary) {
  const needle = q.value.trim().toLowerCase()
  if (!needle) return true
  return [v.name, typeLabel(v.recordTypeKey), v.ownerName].some(s => s.toLowerCase().includes(needle))
}

// --- pinned ------------------------------------------------------------------

const pinned = computed(() => shelf.value.pinned.map(id => byId.value.get(id)).filter((v): v is ViewSummary => !!v))

function movePin(index: number, by: -1 | 1) {
  const ids = pinned.value.map(v => v.id)
  const target = index + by
  if (target < 0 || target >= ids.length) return
  ;[ids[index], ids[target]] = [ids[target]!, ids[index]!]
  setPinOrder(ids)
}

const dragFrom = ref<number | null>(null)
const dragOver = ref<number | null>(null)
// Only a pinned panel being dragged can be dropped; links dragged in from elsewhere can't.
function onDragOver(event: DragEvent, index: number) {
  if (dragFrom.value === null) return
  event.preventDefault()
  dragOver.value = index
}
function onDrop(event: DragEvent, index: number) {
  if (dragFrom.value === null) return
  event.preventDefault()
  const from = dragFrom.value
  dragFrom.value = null
  dragOver.value = null
  if (from === null || from === index) return
  const ids = pinned.value.map(v => v.id)
  const [moved] = ids.splice(from, 1)
  ids.splice(index, 0, moved!)
  setPinOrder(ids)
}

// --- all views -----------------------------------------------------------------

type Audience = 'all' | 'everyone' | 'teams' | 'private' | 'shared'
const AUDIENCES: Array<{ key: Audience, label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'everyone', label: 'Everyone' },
  { key: 'teams', label: 'Teams' },
  { key: 'private', label: 'Private' },
  { key: 'shared', label: 'Shared with me' }
]

function audienceOf(v: ViewSummary): Exclude<Audience, 'all'> {
  if (v.visibility === 'org') return 'everyone'
  if (v.visibility === 'teams') return 'teams'
  return v.builtIn || v.ownerId === myId.value ? 'private' : 'shared'
}

const audience = computed<Audience>({
  get: () => {
    const raw = route.query.show
    return AUDIENCES.some(a => a.key === raw) ? raw as Audience : 'all'
  },
  set: (show) => { router.replace({ query: { ...route.query, show: show === 'all' ? undefined : show } }) }
})

const counts = computed(() => {
  const out: Record<Audience, number> = { all: 0, everyone: 0, teams: 0, private: 0, shared: 0 }
  for (const v of all.value) {
    out.all++
    out[audienceOf(v)]++
  }
  return out
})
const chips = computed(() => AUDIENCES.filter(a => a.key === 'all' || a.key === audience.value || counts.value[a.key] > 0))

type SortKey = 'name' | 'type' | 'layout' | 'owner'
const sort = ref<{ key: SortKey, dir: 1 | -1 }>({ key: 'name', dir: 1 })
function sortBy(key: SortKey) {
  sort.value = sort.value.key === key ? { key, dir: sort.value.dir === 1 ? -1 : 1 } : { key, dir: 1 }
}
function sortValue(v: ViewSummary, key: SortKey): string {
  if (key === 'type') return typeLabel(v.recordTypeKey)
  if (key === 'layout') return VIEWS_LAYOUT_META[v.layout].label
  if (key === 'owner') return v.builtIn ? '' : v.ownerName
  return v.name
}
const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

const rows = computed(() => all.value
  .filter(v => audience.value === 'all' || audienceOf(v) === audience.value)
  .filter(matches)
  .sort((a, b) => sort.value.dir * (collator.compare(sortValue(a, sort.value.key), sortValue(b, sort.value.key)) || collator.compare(a.name, b.name))))

const columns: Array<{ key: SortKey, label: string }> = [
  { key: 'name', label: 'Name' },
  { key: 'type', label: 'Type' },
  { key: 'layout', label: 'Layout' },
  { key: 'owner', label: 'Owner' }
]

// --- starred -------------------------------------------------------------------

const starred = computed(() => shelf.value.starred
  .map(id => byId.value.get(id))
  .filter((v): v is ViewSummary => !!v && matches(v)))
const shownFavorites = computed(() => {
  const needle = q.value.trim().toLowerCase()
  return needle ? favorites.value.filter(f => f.name.toLowerCase().includes(needle)) : favorites.value
})
const viewsPath = useViewsPath()
const { toggleStar } = useViewsShelf()

// --- create --------------------------------------------------------------------

const createOpen = ref(false)
const createAudience = computed(() => audience.value === 'everyone' || audience.value === 'teams' ? 'teams' : 'mine')

useHead({ title: 'Views' })
</script>

<template>
  <div class="max-w-7xl mx-auto space-y-6">
    <div class="flex flex-wrap items-center gap-3">
      <h1 class="flex-1 text-lg font-semibold">
        Views
      </h1>
      <UInput
        ref="findInput"
        v-model="q"
        icon="i-lucide-search"
        placeholder="Find a view"
        aria-label="Find a view"
        class="w-full sm:w-72 order-last sm:order-none"
      >
        <template #trailing>
          <UKbd
            v-if="!q"
            value="/"
          />
          <UButton
            v-else
            icon="i-lucide-x"
            variant="link"
            color="neutral"
            size="xs"
            aria-label="Clear"
            @click="q = ''"
          />
        </template>
      </UInput>
      <UButton
        icon="i-lucide-plus"
        @click="createOpen = true"
      >
        New view
      </UButton>
    </div>

    <UAlert
      v-if="error"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      :title="error"
      :actions="[{ label: 'Retry', color: 'neutral', variant: 'outline', onClick: () => { refresh() } }]"
    />

    <ul
      v-if="!loaded && shelf.pinned.length > 0"
      class="grid gap-4 md:grid-cols-2 xl:grid-cols-3"
      aria-hidden="true"
    >
      <li
        v-for="id in shelf.pinned"
        :key="id"
      >
        <USkeleton class="h-66 rounded-lg" />
      </li>
    </ul>
    <section
      v-else-if="pinned.length > 0"
      aria-labelledby="views-pinned"
    >
      <h2
        id="views-pinned"
        class="sr-only"
      >
        Pinned for everyone
      </h2>
      <ul class="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        <li
          v-for="(view, i) in pinned"
          :key="view.id"
          :draggable="shelf.canPin"
          class="rounded-lg transition-shadow"
          :class="[
            shelf.canPin ? 'cursor-grab active:cursor-grabbing' : '',
            dragOver === i && dragFrom !== i ? 'ring-2 ring-(--ui-primary)' : '',
            dragFrom === i ? 'opacity-50' : ''
          ]"
          @dragstart="dragFrom = shelf.canPin ? i : null"
          @dragend="dragFrom = null; dragOver = null"
          @dragover="onDragOver($event, i)"
          @dragleave="dragOver = dragOver === i ? null : dragOver"
          @drop="onDrop($event, i)"
        >
          <ViewsPinnedPanel
            :view="view"
            :can-pin="shelf.canPin"
            :index="i"
            :count="pinned.length"
            @move="movePin(i, $event)"
          />
        </li>
      </ul>
    </section>

    <p
      v-else-if="loaded && shelf.canPin"
      class="flex items-center gap-2 text-sm text-(--ui-text-muted)"
    >
      <UIcon
        name="i-lucide-pin"
        class="size-4 shrink-0"
      />
      Pin a view open to Everyone from its ⋯ menu to show it here for the whole org.
    </p>

    <div class="grid gap-6 lg:grid-cols-[minmax(0,1fr)_18rem] items-start">
      <UCard :ui="{ header: 'p-0 sm:p-0', body: 'p-0 sm:p-0' }">
        <template #header>
          <div class="flex flex-wrap items-center gap-2 px-4 py-3">
            <h2 class="font-semibold mr-2">
              All views
            </h2>
            <div
              class="flex flex-wrap gap-1.5"
              role="group"
              aria-label="Show views for"
            >
              <UButton
                v-for="a in chips"
                :key="a.key"
                size="xs"
                color="neutral"
                :variant="audience === a.key ? 'solid' : 'outline'"
                class="rounded-full"
                :aria-pressed="audience === a.key"
                @click="audience = a.key"
              >
                {{ a.label }}
                <span class="opacity-70">{{ counts[a.key] }}</span>
              </UButton>
            </div>
          </div>
        </template>

        <div role="table">
          <div
            class="hidden md:grid grid-cols-[1.25rem_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,.9fr)_minmax(0,1.1fr)_auto] gap-x-3 px-4 py-2 text-xs font-medium text-(--ui-text-dimmed) bg-(--ui-bg-elevated)/40 border-b border-(--ui-border)"
            role="row"
          >
            <span role="columnheader" />
            <div
              v-for="c in columns"
              :key="c.key"
              role="columnheader"
              :aria-sort="sort.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : 'none'"
            >
              <button
                type="button"
                class="flex items-center gap-1 text-left hover:text-(--ui-text)"
                @click="sortBy(c.key)"
              >
                {{ c.label }}
                <UIcon
                  v-if="sort.key === c.key"
                  :name="sort.dir === 1 ? 'i-lucide-arrow-up' : 'i-lucide-arrow-down'"
                  class="size-3"
                />
              </button>
            </div>
            <span role="columnheader">Who sees it</span>
            <span
              class="w-16"
              role="columnheader"
            ><span class="sr-only">Actions</span></span>
          </div>

          <div
            v-if="!loaded && pending"
            class="divide-y divide-(--ui-border)"
          >
            <div
              v-for="n in 5"
              :key="n"
              class="flex items-center gap-3 px-4 py-3"
            >
              <USkeleton class="size-5 rounded" />
              <USkeleton class="h-4 w-48" />
            </div>
          </div>
          <div
            v-else-if="rows.length > 0"
            class="divide-y divide-(--ui-border)"
          >
            <ViewsViewTableRow
              v-for="view in rows"
              :key="view.id"
              :view="view"
              :mine="view.ownerId === myId"
            />
          </div>
          <div
            v-else-if="!error"
            class="flex flex-col items-center gap-3 px-4 py-10 text-sm text-(--ui-text-muted)"
          >
            <template v-if="q.trim()">
              No views match “{{ q.trim() }}”.
              <UButton
                variant="outline"
                color="neutral"
                size="sm"
                @click="q = ''"
              >
                Clear search
              </UButton>
            </template>
            <template v-else>
              No views here yet.
              <UButton
                icon="i-lucide-plus"
                size="sm"
                @click="createOpen = true"
              >
                New view
              </UButton>
            </template>
          </div>
        </div>
      </UCard>

      <UCard
        class="order-first lg:order-none"
        :ui="{ header: 'px-4 py-3 sm:px-4', body: 'p-0 sm:p-0 py-1 sm:py-1' }"
      >
        <template #header>
          <h2 class="flex items-center gap-2 font-semibold">
            <UIcon
              name="i-lucide-star"
              class="size-4 text-(--ui-text-muted)"
            />
            Starred
          </h2>
        </template>
        <ul v-if="starred.length > 0">
          <li
            v-for="view in starred"
            :key="view.id"
            class="flex items-center pr-2 hover:bg-(--ui-bg-elevated)/50"
          >
            <NuxtLink
              :to="viewsPath(`/${view.id}`)"
              class="flex flex-1 min-w-0 items-center gap-3 px-4 py-3"
            >
              <UIcon
                :name="view.icon || VIEWS_LAYOUT_META[view.layout].icon"
                class="size-5 shrink-0 text-(--ui-text-muted)"
              />
              <span class="min-w-0">
                <span class="block text-sm font-medium truncate">{{ view.name }}</span>
                <span class="block text-xs text-(--ui-text-muted) truncate">{{ typeLabel(view.recordTypeKey) }} · {{ VIEWS_LAYOUT_META[view.layout].label }}</span>
              </span>
            </NuxtLink>
            <UTooltip text="Remove star">
              <UButton
                icon="i-lucide-star"
                variant="ghost"
                color="warning"
                size="xs"
                :aria-label="`Remove star from ${view.name}`"
                @click="toggleStar(view)"
              />
            </UTooltip>
          </li>
        </ul>
        <p
          v-else-if="!q.trim()"
          class="px-4 py-3 text-sm text-(--ui-text-muted)"
        >
          Star a view to keep it here.
        </p>
        <p
          v-else-if="shownFavorites.length === 0"
          class="px-4 py-3 text-sm text-(--ui-text-muted)"
        >
          No starred views match.
        </p>

        <template v-if="shownFavorites.length > 0">
          <h3 class="px-4 pt-3 pb-1 text-xs font-medium text-(--ui-text-dimmed)">
            Cards and boards
          </h3>
          <ul>
            <li
              v-for="favorite in shownFavorites"
              :key="`${favorite.kind}:${favorite.recordId}`"
            >
              <ViewsFavoriteRow :favorite="favorite" />
            </li>
          </ul>
        </template>
      </UCard>
    </div>

    <ViewsViewCreateModal
      v-model:open="createOpen"
      :audience="createAudience"
    />
  </div>
</template>
