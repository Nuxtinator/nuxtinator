<script setup lang="ts">
// A folder in a landing-page list: a row with its name and how many of the
// list's views it holds, which expands to show them. Collapsed unless the
// caller expanded it (kept for them) or `forceOpen` (a search). People with
// views.pin rename, move and delete it from its ⋯ menu; deleting leaves its
// views in place, back in the list.
import type { ViewSummary, ViewsFolder } from '../../utils/views-types'

const props = defineProps<{
  folder: ViewsFolder
  views: ViewSummary[]
  forceOpen?: boolean
  /** The folders shown in the same list, in order: Move up / down step past these. */
  siblings: string[]
}>()

const { shelf, setFolderOpen, setFolderOrder, deleteFolder } = useViewsShelf()
const { openRename } = useViewsFolderModal()
const confirmAction = useConfirm()

const expanded = computed(() => props.forceOpen || props.folder.open)
const listId = computed(() => `views-folder-${props.folder.id}`)

function toggle() {
  if (props.forceOpen) return
  setFolderOpen(props.folder, !props.folder.open)
}

function move(by: -1 | 1) {
  const at = props.siblings.indexOf(props.folder.id)
  const target = props.siblings[at + by]
  if (!target) return
  const ids = shelf.value.folders.map(f => f.id).filter(id => id !== props.folder.id)
  ids.splice(ids.indexOf(target) + (by === 1 ? 1 : 0), 0, props.folder.id)
  setFolderOrder(ids)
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

const menu = computed(() => {
  const at = props.siblings.indexOf(props.folder.id)
  return [
    [
      { label: 'Rename', icon: 'i-lucide-pencil', onSelect: () => openRename(props.folder) },
      { label: 'Move up', icon: 'i-lucide-arrow-up', disabled: at <= 0, onSelect: () => move(-1) },
      { label: 'Move down', icon: 'i-lucide-arrow-down', disabled: at < 0 || at >= props.siblings.length - 1, onSelect: () => move(1) }
    ],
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
        v-for="view in views"
        :key="view.id"
      >
        <ViewsViewListRow
          :view="view"
          indent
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
