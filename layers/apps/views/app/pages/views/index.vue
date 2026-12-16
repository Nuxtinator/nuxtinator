<script setup lang="ts">
// Views landing: the views pinned for everyone in the org as panels (their
// records per status and what's due next), then three columns: the caller's
// starred views and favorite cards and boards (left out when there are none),
// the views open to everyone (and to the caller's teams), and the caller's
// private views (and those shared with them). Lists show names only, sorted by
// name, so a view stays where people left it. The Everyone and Teams lists
// hold the org's folders too, collapsed unless the person expanded them, in
// the order people with views.pin arranged; what nobody placed follows by
// name. "Find a view" (or /) filters every list and opens the folders with a
// match.
import type { ViewSummary, ViewsListEntry } from '../../utils/views-types'

definePageMeta({ middleware: 'auth' })

const { pending, error, refresh, items, builtIns } = useViewsList()
const { items: favorites, refresh: refreshFavorites } = useViewsFavorites()
const { shelf, refresh: refreshShelf, setPinOrder } = useViewsShelf()
const { types, ensureTypes } = useRecordsTypes()
const { user } = useAuth()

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

// The folder a view shows in: only views open to Everyone or a team sit in one.
function folderOf(v: ViewSummary) {
  if (!v.folderId || v.visibility === 'private') return undefined
  return shelf.value.folders.find(f => f.id === v.folderId)
}

function matches(v: ViewSummary) {
  const needle = q.value.trim().toLowerCase()
  if (!needle) return true
  return [v.name, typeLabel(v.recordTypeKey), v.ownerName, folderOf(v)?.name ?? ''].some(s => s.toLowerCase().includes(needle))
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

// --- groups ------------------------------------------------------------------

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })
const shown = computed(() => all.value.filter(matches).sort((a, b) => collator.compare(a.name, b.name)))
const everyone = computed(() => shown.value.filter(v => v.visibility === 'org'))
const teamViews = computed(() => shown.value.filter(v => v.visibility === 'teams'))
const privateViews = computed(() => shown.value.filter(v => v.visibility === 'private' && (v.builtIn || v.ownerId === myId.value)))
const sharedWithMe = computed(() => shown.value.filter(v => v.visibility === 'private' && !v.builtIn && v.ownerId !== myId.value))
const searching = computed(() => q.value.trim() !== '')

// --- folders ---------------------------------------------------------------------

// Placed items by position, then the rest by name.
function byArrangement(a: { position: number | null, name: string }, b: { position: number | null, name: string }) {
  if (a.position !== null && b.position !== null && a.position !== b.position) return a.position - b.position
  if (a.position !== null && b.position === null) return -1
  if (a.position === null && b.position !== null) return 1
  return collator.compare(a.name, b.name)
}

const byViewArrangement = (a: ViewSummary, b: ViewSummary) =>
  byArrangement({ position: a.listPosition, name: a.name }, { position: b.listPosition, name: b.name })

// A list's folders and the views outside them, in the org's order. People
// who arrange folders also see the empty ones, under Everyone.
const filledFolders = computed(() => new Set(all.value.map(v => folderOf(v)?.id).filter(Boolean)))
function arrange(list: ViewSummary[], withEmpty = false): ViewsListEntry[] {
  const folders = shelf.value.folders
    .map(folder => ({ folder, views: list.filter(v => folderOf(v)?.id === folder.id).sort(byViewArrangement) }))
    .filter(g => g.views.length > 0 || (withEmpty && shelf.value.canPin && !searching.value && !filledFolders.value.has(g.folder.id)))
  const entries: Array<ViewsListEntry & { position: number | null, name: string }> = [
    ...folders.map(g => ({ kind: 'folder' as const, id: g.folder.id, folder: g.folder, views: g.views, position: g.folder.position, name: g.folder.name })),
    ...list.filter(v => !folderOf(v)).map(v => ({ kind: 'view' as const, id: v.id, view: v, position: v.listPosition, name: v.name }))
  ]
  return entries.sort(byArrangement)
}
const everyoneEntries = computed(() => arrange(everyone.value, true))
const teamsEntries = computed(() => arrange(teamViews.value))
// A filtered list can't be arranged: the views it hides would lose their place.
const arrangeable = computed(() => shelf.value.canPin && !searching.value)

// --- starred -------------------------------------------------------------------

const starred = computed(() => shelf.value.starred
  .map(id => byId.value.get(id))
  .filter((v): v is ViewSummary => !!v && matches(v)))
const shownFavorites = computed(() => {
  const needle = q.value.trim().toLowerCase()
  return needle ? favorites.value.filter(f => f.name.toLowerCase().includes(needle)) : favorites.value
})
const showStarred = computed(() => starred.value.length > 0 || shownFavorites.value.length > 0)
const nothingFound = computed(() => searching.value && shown.value.length === 0 && !showStarred.value)
const viewsPath = useViewsPath()
const { toggleStar } = useViewsShelf()

// --- create --------------------------------------------------------------------

const createOpen = ref(false)
const createAudience = ref<'mine' | 'teams' | 'everyone'>('mine')
function openCreate(audience: 'mine' | 'teams' | 'everyone') {
  createAudience.value = audience
  createOpen.value = true
}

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
        @click="openCreate('mine')"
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

    <div
      v-if="nothingFound"
      class="flex flex-col items-center gap-3 py-10 text-sm text-(--ui-text-muted)"
    >
      No views match “{{ q.trim() }}”.
      <UButton
        variant="outline"
        color="neutral"
        size="sm"
        @click="q = ''"
      >
        Clear search
      </UButton>
    </div>
    <div
      v-else
      class="grid gap-6 items-start md:grid-cols-2"
      :class="showStarred ? 'xl:grid-cols-3' : ''"
    >
      <UCard
        v-if="showStarred"
        :ui="{ header: 'px-4 py-2.5 sm:px-4', body: 'p-0 sm:p-0 py-1 sm:py-1' }"
      >
        <template #header>
          <h2 class="flex items-center gap-2 h-8 font-semibold">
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

      <div
        v-if="!searching || everyone.length + teamViews.length > 0"
        class="space-y-6"
      >
        <ViewsViewGroup
          v-if="!searching || everyone.length > 0"
          title="Everyone"
          icon="i-lucide-users"
          :entries="everyoneEntries"
          :folders-open="searching"
          :arrangeable="arrangeable"
          :loading="!loaded"
          add-label="New view for everyone"
          :add-folder="shelf.canPin"
          empty="No views open to everyone yet."
          @add="openCreate('everyone')"
        />
        <ViewsViewGroup
          v-if="teamViews.length > 0"
          title="Teams"
          icon="i-lucide-users-round"
          :entries="teamsEntries"
          :folders-open="searching"
          :arrangeable="arrangeable"
          add-label="New view for a team"
          @add="openCreate('teams')"
        />
      </div>

      <div
        v-if="!searching || privateViews.length + sharedWithMe.length > 0"
        class="space-y-6"
      >
        <ViewsViewGroup
          v-if="!searching || privateViews.length > 0"
          title="Private"
          icon="i-lucide-lock"
          :views="privateViews"
          :loading="!loaded"
          add-label="New private view"
          empty="No private views yet."
          @add="openCreate('mine')"
        />
        <ViewsViewGroup
          v-if="sharedWithMe.length > 0"
          title="Shared with me"
          icon="i-lucide-link"
          :views="sharedWithMe"
        />
      </div>
    </div>

    <ViewsViewCreateModal
      v-model:open="createOpen"
      :audience="createAudience"
    />
    <ViewsFolderModal />
  </div>
</template>
