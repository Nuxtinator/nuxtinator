<script setup lang="ts">
// One group of views on the landing page (Everyone, Teams, Private, Shared
// with me): a card with the group's name and count, a "+" that creates a view
// for that group when `addLabel` is given, a "New folder" button when
// `addFolder`, then its rows. Everyone and Teams pass `entries`, their folders
// and views in the org's order, which people with views.pin rearrange by
// dragging when `arrangeable`; the other groups pass `views`, sorted by name.
import type { ViewSummary, ViewsListEntry, ViewsListItem } from '../../utils/views-types'

const props = defineProps<{
  title: string
  icon: string
  /** The rows of a group sorted by name. */
  views?: ViewSummary[]
  /** The rows of an arranged group, in order. */
  entries?: ViewsListEntry[]
  /** Show every folder open (a search). */
  foldersOpen?: boolean
  /** The caller can rearrange `entries`. */
  arrangeable?: boolean
  loading?: boolean
  /** The "+" button's label; no button without it. */
  addLabel?: string
  addFolder?: boolean
  empty?: string
}>()

defineEmits<{
  add: []
}>()

const { openCreate: openNewFolder } = useViewsFolderModal()
const { arrange } = useViewsShelf()
const drag = useViewsListDrag(() => props.title)

const order = computed<ViewsListItem[]>(() => (props.entries ?? []).map(e => ({ kind: e.kind, id: e.id })))
const count = computed(() => props.entries
  ? props.entries.reduce((n, e) => n + (e.kind === 'folder' ? e.views.length : 1), 0)
  : (props.views ?? []).length)
const hasRows = computed(() => (props.entries ?? props.views ?? []).length > 0)

function onDragStart(event: DragEvent, i: number) {
  if (props.arrangeable) drag.start(event, i)
}

function onDrop(event: DragEvent, i: number) {
  const moved = drag.drop(event, i)
  if (moved) arrange(null, viewsMoveItem(order.value, moved[0], moved[1]))
}
</script>

<template>
  <UCard :ui="{ header: 'px-4 py-2.5 sm:px-4', body: 'p-0 sm:p-0' }">
    <template #header>
      <div class="flex items-center gap-2">
        <UIcon
          :name="icon"
          class="size-4 text-(--ui-text-muted)"
        />
        <h2 class="font-semibold">
          {{ title }}
        </h2>
        <span
          v-if="!loading"
          class="text-xs text-(--ui-text-dimmed)"
        >{{ count }}</span>
        <div class="ml-auto flex items-center">
          <UTooltip
            v-if="addFolder"
            text="New folder"
          >
            <UButton
              icon="i-lucide-folder-plus"
              variant="ghost"
              color="neutral"
              size="sm"
              aria-label="New folder"
              @click="openNewFolder()"
            />
          </UTooltip>
          <UButton
            v-if="addLabel"
            icon="i-lucide-plus"
            variant="ghost"
            color="neutral"
            size="sm"
            :aria-label="addLabel"
            @click="$emit('add')"
          />
        </div>
      </div>
    </template>
    <div
      v-if="loading"
      class="divide-y divide-(--ui-border)"
    >
      <div
        v-for="n in 3"
        :key="n"
        class="flex items-center gap-3 h-11 px-4"
      >
        <USkeleton class="size-5 rounded" />
        <USkeleton class="h-4 w-40" />
      </div>
    </div>
    <ul
      v-else-if="hasRows"
      class="divide-y divide-(--ui-border)"
    >
      <template v-if="entries">
        <li
          v-for="(entry, i) in entries"
          :key="`${entry.kind}:${entry.id}`"
          :draggable="arrangeable"
          :class="[
            drag.isOver(i) ? 'ring-2 ring-inset ring-(--ui-primary)' : '',
            drag.isDragged(i) ? 'opacity-50' : ''
          ]"
          @dragstart="onDragStart($event, i)"
          @dragover="drag.over($event, i)"
          @drop="onDrop($event, i)"
          @dragend="drag.end()"
        >
          <ViewsViewFolder
            v-if="entry.kind === 'folder'"
            :folder="entry.folder"
            :views="entry.views"
            :force-open="foldersOpen"
            :group="title"
            :order="arrangeable ? order : undefined"
          />
          <ViewsViewListRow
            v-else
            :view="entry.view"
            :order="arrangeable ? order : undefined"
          />
        </li>
      </template>
      <template v-else>
        <li
          v-for="view in views"
          :key="view.id"
        >
          <ViewsViewListRow :view="view" />
        </li>
      </template>
    </ul>
    <p
      v-else
      class="px-4 py-3 text-sm text-(--ui-text-muted)"
    >
      {{ empty }}
    </p>
  </UCard>
</template>
