<script setup lang="ts">
// One card: record name plus the view's chosen card fields, in the order the
// view chose, each led by its field's icon with the label on hover. Values
// come from the record row (status, timestamps, jsonb
// fields), from the board's grouping values, or from the side-table values
// the feed attaches for the chosen keys — so any field of the type can be
// shown. User fields render as each person's avatar, named on hover;
// connection fields as names, a count, or done-progress, per the layout. A
// cover field's first image tops the card. Clicking the card opens its
// details; clicking its subtasks value opens the board of those subtasks.
// Fields the tab keeps on its cards when empty show as "Add <field>" until
// set, and clicking one, set or not, opens its editor on the card.
// Right-clicking the card opens its actions (useViewsCardMenu). A card that
// matches one of the tab's color rules is tinted and bordered in its color.
// The subtasks value carries how many open tasks under the card are the
// viewer's. With the board's Mine switch on, the viewer's cards are outlined
// and list the first of those tasks, and the rest fade.
import type { RecordsFieldSetting } from '#records/client'
import type { ViewsBoardItem, ViewsConnectionDisplay } from '../../utils/views-types'
import type { ViewsCardValue } from '../../composables/useViewsCardValues'
import CardFieldPopover from './CardFieldPopover.vue'

// The root is the menu, which renders no element; attributes go to the card.
defineOptions({ inheritAttrs: false })

const props = defineProps<{
  item: ViewsBoardItem
  fields: RecordsFieldSetting[]
  cardFields: string[]
  /** How each connection card field shows; unlisted ones show names. */
  cardConnections?: Record<string, ViewsConnectionDisplay>
  /** The board's grouping field key, whose values ride on groupValues. */
  groupFieldKey: string | null
  /** An attachments field whose first image tops the card. */
  coverKey?: string | null
  /** Card fields kept on the card when empty, and set from it. */
  showEmpty?: string[]
  /** The caller can change the view's own fields. */
  canEditViewFields?: boolean
  /** The record type, for the tags editor's suggestions. */
  typeKey?: string
  /** The board's Mine switch is on. */
  mine?: boolean
}>()

const emit = defineEmits<{
  open: [recordId: string]
  dragstart: [event: DragEvent]
  dragend: []
  /** A field was set from the card; `previous` is the value its editor showed. */
  setField: [payload: { field: RecordsFieldSetting, value: unknown, previous: unknown }]
}>()

const { byId, ensureUsers } = useRecordsUsers()
onMounted(() => {
  ensureUsers().catch(() => {
    // Avatars fall back to ids; nothing to surface on a card.
  })
})
const displayName = (id: string) => byId.value.get(id)?.name ?? 'Unknown user'

// Beyond a handful the avatars crowd the card; the rest show as a count.
const USER_CAP = 3

const values = useViewsCardValues(() => props)
const isEmptyUser = (value: ViewsCardValue) => !!value.empty && value.edit?.field.kind === 'user_select'

const cover = computed(() => {
  if (!props.coverKey) return null
  const raw = props.item.fields?.[props.coverKey] ?? props.item.viewValues?.[props.coverKey]
  return recordsAttachmentList(raw).find(recordsIsImage) ?? null
})

function onDragStart(event: DragEvent) {
  emit('dragstart', event)
}

// The subtasks value opens the card's own board instead of its details.
const { openBoard } = useViewsSubtasksBoard()
function onDrill(event: MouseEvent) {
  event.stopPropagation()
  openBoard(props.item.id)
}

// Cards in a closed status (done, archived) show faded until hovered.
const closed = computed(() => {
  const status = props.item.status
  return !!status && !!props.fields.find(f => f.column === 'status')?.options?.[status]?.closed
})

const colorStyle = computed(() => viewsCardColorStyle(props.item.color))

const { user } = useAuth()
const me = computed(() => {
  const id = (user.value as { id?: string } | null)?.id ?? ''
  return { id, name: byId.value.get(id)?.name, image: byId.value.get(id)?.avatarUrl }
})
const myTasks = computed(() => props.mine && props.item.mine?.count ? props.item.mine : null)
const fade = computed(() => {
  if (props.item.pending) return 'opacity-60'
  if (props.mine && !props.item.mine) return 'opacity-40 hover:opacity-100'
  return closed.value ? 'opacity-50 hover:opacity-100' : ''
})

const cardMenu = useViewsCardMenu()
const menuItems = computed(() => props.item.pending ? [] : cardMenu(props.item))

function editorProps(edit: { field: RecordsFieldSetting, value: unknown }) {
  const suggestUrl = edit.field.kind === 'tags' && props.typeKey && !viewsIsViewField(edit.field)
    ? `/api/records/entries/${props.typeKey}/tags?field=${edit.field.key}`
    : undefined
  return { field: edit.field, value: edit.value, suggestUrl }
}
</script>

<template>
  <UContextMenu
    :items="menuItems"
    :disabled="menuItems.length === 0"
  >
    <!-- pointer-events is inline: the menu's trigger sets it there too. -->
    <button
      v-bind="$attrs"
      type="button"
      draggable="true"
      class="w-full text-left rounded-lg border px-3 py-2 space-y-1 shadow-xs cursor-grab active:cursor-grabbing transition"
      :class="[
        colorStyle?.card ?? 'border-(--ui-border) bg-(--ui-bg-elevated) hover:border-(--ui-border-accented)',
        fade,
        mine && item.mine ? 'ring-2 ring-(--ui-primary)' : ''
      ]"
      :style="item.pending ? { pointerEvents: 'none' } : undefined"
      @click="emit('open', item.id)"
      @dragstart="onDragStart"
      @dragend="emit('dragend')"
    >
      <img
        v-if="cover"
        :src="cover.url"
        :alt="cover.name"
        loading="lazy"
        class="-mx-3 -mt-2 mb-2 w-[calc(100%+1.5rem)] max-w-none h-32 object-cover rounded-t-lg"
      >
      <p class="text-sm font-medium leading-snug">
        {{ item.name }}
      </p>
      <dl
        v-if="values.length > 0"
        class="space-y-1"
      >
        <div
          v-for="value in values"
          :key="value.key"
          class="flex items-center gap-1.5 text-xs"
        >
          <dt
            class="flex shrink-0"
            :class="value.empty ? 'text-(--ui-text-dimmed)' : 'text-(--ui-text-toned)'"
            :title="value.label"
          >
            <UIcon
              :name="value.icon"
              class="size-3.5"
            />
            <span class="sr-only">{{ value.label }}</span>
          </dt>
          <dd
            class="flex min-w-0"
            :class="value.progress ? 'flex-1' : ''"
          >
            <component
              :is="value.edit ? CardFieldPopover : 'div'"
              v-bind="value.edit ? editorProps(value.edit) : {}"
              class="flex items-center min-w-0"
              :class="[
                value.progress ? 'flex-1 gap-1.5' : 'gap-1',
                value.drill || value.edit ? '-mx-1 px-1 rounded cursor-pointer hover:bg-(--ui-bg-accented)' : ''
              ]"
              :title="value.drill ? `Open the ${value.label.toLowerCase()} board` : undefined"
              @click="value.drill && onDrill($event)"
              @commit="(next: unknown, previous: unknown) => value.edit && emit('setField', { field: value.edit.field, value: next, previous })"
            >
              <template v-if="isEmptyUser(value)">
                <span
                  class="inline-flex size-5 items-center justify-center rounded-full border border-dotted border-(--ui-text-dimmed) text-[10px] font-medium text-(--ui-text-dimmed)"
                  aria-hidden="true"
                >A</span>
                <span class="sr-only">Add {{ value.label }}</span>
              </template>
              <span
                v-else-if="value.empty"
                class="px-1 rounded border border-dotted border-(--ui-border-accented) text-(--ui-text-dimmed) truncate"
              >
                Add {{ value.label }}
              </span>
              <template v-else-if="value.userIds">
                <UAvatar
                  v-for="id in value.userIds.slice(0, USER_CAP)"
                  :key="id"
                  v-bind="userAvatarProps({ id, name: byId.get(id)?.name, image: byId.get(id)?.avatarUrl })"
                  :alt="displayName(id)"
                  :title="displayName(id)"
                  size="2xs"
                />
                <span
                  v-if="value.userIds.length > USER_CAP"
                  class="text-(--ui-text-muted)"
                  :title="value.userIds.slice(USER_CAP).map(displayName).join(', ')"
                >
                  +{{ value.userIds.length - USER_CAP }}
                </span>
              </template>
              <template v-else-if="value.progress">
                <UProgress
                  :model-value="value.progress.done"
                  :max="value.progress.total"
                  size="xs"
                  class="flex-1 max-w-24"
                />
                <span class="text-(--ui-text-highlighted) tabular-nums">{{ value.text }}</span>
                <ViewsMineChip
                  v-if="value.mine"
                  :count="value.mine"
                />
                <UIcon
                  v-if="value.drill"
                  name="i-lucide-chevron-right"
                  class="size-3.5 text-(--ui-text-muted) ml-auto shrink-0"
                />
              </template>
              <template v-else>
                <span
                  class="truncate"
                  :class="value.tone === 'error' ? 'text-(--ui-error) font-medium' : value.tone === 'warning' ? 'text-(--ui-warning) font-medium' : 'text-(--ui-text-highlighted)'"
                >
                  {{ value.text }}
                </span>
                <ViewsMineChip
                  v-if="value.mine"
                  :count="value.mine"
                />
              </template>
            </component>
          </dd>
        </div>
      </dl>
      <div
        v-if="myTasks"
        class="-mx-3 -mb-2 mt-2 px-3 pt-1.5 pb-2 space-y-0.5 rounded-b-lg border-t border-dashed border-(--ui-border-accented) bg-(--ui-primary)/5 hover:bg-(--ui-primary)/10"
        title="Open the board"
        @click="onDrill"
      >
        <p class="flex items-center gap-1.5 text-xs font-medium text-(--ui-primary)">
          <UAvatar
            v-bind="userAvatarProps(me)"
            size="3xs"
          />
          Yours · {{ myTasks.count }} open
        </p>
        <p
          v-for="task in myTasks.tasks"
          :key="task.id"
          class="ps-5 text-xs text-(--ui-text-highlighted) truncate"
        >
          {{ task.name }}
        </p>
        <p
          v-if="myTasks.count > myTasks.tasks.length"
          class="ps-5 text-xs text-(--ui-text-muted)"
        >
          +{{ myTasks.count - myTasks.tasks.length }} more
        </p>
      </div>
    </button>
  </UContextMenu>
</template>
