<script setup lang="ts">
// A folder in a landing-page list: a row with its name and how many of the
// list's views it holds, which expands to show them. Collapsed unless the
// caller expanded it (kept for them) or `forceOpen` (a search). People with
// views.pin rename, move and delete it from its ⋯ menu; deleting leaves its
// views in place, back in the list. Given `order` (the list it sits in), they
// also move it, and drag its views into any order.
import type { ViewSummary, ViewsFolder, ViewsListItem } from '../../utils/views-types'

const props = defineProps<{
  folder: ViewsFolder
  /** The list's views in it, in order. */
  views: ViewSummary[]
  forceOpen?: boolean
  /** The group it's shown in (Everyone, Teams). */
  group: string
  /** The list it sits in, when the caller can rearrange it. */
  order?: ViewsListItem[]
}>()

const { shelf, setFolderOpen, moveInList, arrange, deleteFolder } = useViewsShelf()
const { openRename } = useViewsFolderModal()
const confirmAction = useConfirm()
const drag = useViewsListDrag(() => `${props.group}/${props.folder.id}`)

const expanded = computed(() => props.forceOpen || props.folder.open)
const listId = computed(() => `views-folder-${props.group}-${props.folder.id}`)
const self = computed<ViewsListItem>(() => ({ kind: 'folder', id: props.folder.id }))
const inner = computed<ViewsListItem[]>(() => props.views.map(v => ({ kind: 'view', id: v.id })))

function toggle() {
  if (props.forceOpen) return
  setFolderOpen(props.folder, !props.folder.open)
}

async function remove() {
  const ok = await confirmAction({
    title: `Delete the folder ${props.folder.name}?`,
    description: 'Its views stay, back in the list, for everyone in the org.',
    confirmLabel: 'Delete folder',
    color: 'error'
  })
  if (ok) await deleteFolder(props.folder)
}

function onDragStart(event: DragEvent, i: number) {
  if (props.order) drag.start(event, i)
}

function onDrop(event: DragEvent, i: number) {
  const moved = drag.drop(event, i)
  if (moved) arrange(props.folder.id, viewsMoveItem(inner.value, moved[0], moved[1]))
}

const menu = computed(() => {
  const order = props.order
  const at = order ? order.findIndex(i => i.kind === 'folder' && i.id === props.folder.id) : -1
  const arrangeItems = order
    ? [
        { label: 'Move up', icon: 'i-lucide-arrow-up', disabled: at <= 0, onSelect: () => moveInList(null, order, self.value, -1) },
        { label: 'Move down', icon: 'i-lucide-arrow-down', disabled: at < 0 || at >= order.length - 1, onSelect: () => moveInList(null, order, self.value, 1) }
      ]
    : []
  return [
    [{ label: 'Rename', icon: 'i-lucide-pencil', onSelect: () => openRename(props.folder) }, ...arrangeItems],
    [{ label: 'Delete folder', icon: 'i-lucide-trash-2', color: 'error' as const, onSelect: remove }]
  ]
})
</script>

<template>
  <div>
    <div class="group relative flex items-center gap-3 h-11 px-4 hover:bg-(--ui-bg-elevated)/50 focus-within:bg-(--ui-bg-elevated)/50">
      <UIcon
        :name="expanded ? 'i-lucide-folder-open' : 'i-lucide-folder'"
        class="size-5 shrink-0 text-(--ui-text-muted)"
        aria-hidden="true"
      />
      <button
        type="button"
        class="flex flex-1 min-w-0 items-center gap-1.5 text-left text-sm font-medium text-(--ui-text-highlighted) outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-(--ui-primary)"
        :aria-expanded="expanded"
        :aria-controls="listId"
        @click="toggle"
      >
        <span class="truncate">{{ folder.name }}</span>
        <span class="shrink-0 text-xs font-normal text-(--ui-text-dimmed)">{{ views.length }}</span>
        <UIcon
          name="i-lucide-chevron-right"
          class="size-4 shrink-0 text-(--ui-text-dimmed) transition-transform"
          :class="expanded ? 'rotate-90' : ''"
          aria-hidden="true"
        />
      </button>
      <UDropdownMenu
        v-if="shelf.canPin"
        :items="menu"
      >
        <UButton
          icon="i-lucide-ellipsis"
          variant="ghost"
          color="neutral"
          size="sm"
          class="relative z-10 md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 md:group-focus-within:opacity-100 data-[state=open]:opacity-100"
          :aria-label="`${folder.name} options`"
        />
      </UDropdownMenu>
    </div>
    <ul
      v-if="expanded"
      :id="listId"
      class="divide-y divide-(--ui-border) border-t border-(--ui-border)"
    >
      <li
        v-for="(view, i) in views"
        :key="view.id"
        :draggable="!!order"
        :class="[
          drag.isOver(i) ? 'ring-2 ring-inset ring-(--ui-primary)' : '',
          drag.isDragged(i) ? 'opacity-50' : ''
        ]"
        @dragstart="onDragStart($event, i)"
        @dragover="drag.over($event, i)"
        @drop="onDrop($event, i)"
        @dragend="drag.end()"
      >
        <ViewsViewListRow
          :view="view"
          indent
          :order="order ? inner : undefined"
          :folder-id="folder.id"
        />
      </li>
      <li
        v-if="views.length === 0"
        class="h-11 flex items-center pl-12 pr-4 text-sm text-(--ui-text-muted)"
      >
        No views in this folder yet.
      </li>
    </ul>
  </div>
</template>
