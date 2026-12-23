<script setup lang="ts">
// One row of a list tab: its number, a done checkbox (on types with a single
// closed status), the record name, and the tab's card fields as chips. The row
// drags to reorder or into another section. Its subtasks progress, with how
// many open tasks under it are the viewer's, links to the board of those
// subtasks. Its actions (useViewsCardMenu) open on
// right-click and from its ⋯ button. A row that matches one of the tab's
// color rules is tinted in its color.
import type { RecordsFieldSetting } from '#records/client'
import type { ViewsBoardItem, ViewsConnectionDisplay } from '../../utils/views-types'

// The root is the menu, which renders no element; attributes go to the row.
defineOptions({ inheritAttrs: false })

const props = defineProps<{
  item: ViewsBoardItem
  /** The row's place in its section, from 1. */
  number: number
  fields: RecordsFieldSetting[]
  cardFields: string[]
  cardConnections?: Record<string, ViewsConnectionDisplay>
  groupFieldKey: string | null
  /** null hides the checkbox. */
  done: boolean | null
  /** Shown while another row is dragged over this one. */
  dropBefore: boolean
}>()

const emit = defineEmits<{
  open: [recordId: string]
  toggle: [done: boolean]
  dragstart: [event: DragEvent]
  dragend: []
}>()

const { byId } = useRecordsUsers()
const displayName = (id: string) => byId.value.get(id)?.name ?? 'Unknown user'
const NuxtLink = resolveComponent('NuxtLink')
const { boardRoute } = useViewsSubtasksBoard()

// A status chip repeats what the checkbox already says.
const shownFields = computed(() =>
  props.done === null ? props.cardFields : props.cardFields.filter(k => k !== 'status'))

const values = useViewsCardValues(() => ({
  item: props.item,
  fields: props.fields,
  cardFields: shownFields.value,
  cardConnections: props.cardConnections,
  groupFieldKey: props.groupFieldKey
}))

const colorStyle = computed(() => viewsCardColorStyle(props.item.color))

const cardMenu = useViewsCardMenu()
const menuItems = computed(() => props.item.pending ? [] : cardMenu(props.item))
</script>

<template>
  <UContextMenu
    :items="menuItems"
    :disabled="menuItems.length === 0"
  >
    <!-- pointer-events is inline: the menu's trigger sets it there too. -->
    <div
      v-bind="$attrs"
      draggable="true"
      class="group relative flex items-center gap-3 px-3 py-2 border-b border-(--ui-border) cursor-grab active:cursor-grabbing"
      :class="[colorStyle?.row ?? 'bg-(--ui-bg) hover:bg-(--ui-bg-elevated)/50', item.pending ? 'opacity-60' : '']"
      :style="item.pending ? { pointerEvents: 'none' } : undefined"
      @dragstart="emit('dragstart', $event)"
      @dragend="emit('dragend')"
    >
      <div
        v-if="dropBefore"
        class="absolute inset-x-0 -top-px h-0.5 bg-(--ui-primary)"
      />
      <span class="min-w-6 shrink-0 text-right text-xs tabular-nums text-(--ui-text-dimmed)">{{ number }}</span>
      <UCheckbox
        v-if="done !== null"
        :model-value="done"
        :aria-label="done ? 'Mark as not done' : 'Mark as done'"
        @update:model-value="emit('toggle', $event === true)"
        @click.stop
      />
      <button
        type="button"
        class="flex-1 min-w-0 text-left text-sm truncate"
        :class="done ? 'line-through text-(--ui-text-muted)' : ''"
        @click="emit('open', item.id)"
      >
        {{ item.name }}
      </button>
      <div class="flex items-center gap-1.5 shrink-0 max-w-[55%] overflow-hidden">
        <template
          v-for="value in values"
          :key="value.key"
        >
          <span
            v-if="value.userIds"
            class="inline-flex items-center gap-1"
            :title="value.userIds.map(displayName).join(', ')"
          >
            <UAvatar
              v-for="id in value.userIds.slice(0, 3)"
              :key="id"
              v-bind="recordsPersonAvatarProps(id, byId.get(id))"
              :alt="displayName(id)"
              size="2xs"
            />
          </span>
          <component
            :is="value.drill ? NuxtLink : 'span'"
            v-else-if="value.progress"
            :to="value.drill ? boardRoute(item.id) : undefined"
            :title="value.drill ? `Open the ${value.label.toLowerCase()} board` : undefined"
            class="inline-flex items-center gap-1 text-xs text-(--ui-text-muted) tabular-nums"
            :class="value.drill ? 'rounded px-1 hover:bg-(--ui-bg-elevated) hover:text-(--ui-text)' : ''"
          >
            <UProgress
              :model-value="value.progress.done"
              :max="value.progress.total"
              size="xs"
              class="w-12"
            />
            {{ value.text }}
            <ViewsMineChip
              v-if="value.mine"
              :count="value.mine"
            />
            <UIcon
              v-if="value.drill"
              name="i-lucide-chevron-right"
              class="size-3.5 text-(--ui-text-dimmed)"
            />
          </component>
          <UBadge
            v-else
            variant="subtle"
            :color="value.tone ?? 'neutral'"
            size="sm"
            class="truncate"
            :title="value.label"
          >
            {{ value.text }}
          </UBadge>
        </template>
      </div>
      <UDropdownMenu
        v-if="menuItems.length > 0"
        :items="menuItems"
      >
        <UButton
          icon="i-lucide-ellipsis"
          variant="ghost"
          color="neutral"
          size="xs"
          class="opacity-0 group-hover:opacity-100"
          aria-label="Row options"
          @click.stop
        />
      </UDropdownMenu>
    </div>
  </UContextMenu>
</template>
