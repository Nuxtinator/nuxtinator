<script setup lang="ts">
// A view pinned for everyone, as a panel on the landing page: how many of its
// records sit in each status, the next open ones by due date, and a link to
// the view (on a phone, the counts and the link only). People who may pin arrange the panels by dragging them or from
// the ⋯ menu, which also unpins.
import type { ViewSummary, ViewsSummary } from '../../utils/views-types'

const props = defineProps<{
  view: ViewSummary
  canPin: boolean
  /** Its place among the pinned views, and how many there are. */
  index: number
  count: number
}>()

const emit = defineEmits<{
  move: [by: -1 | 1]
}>()

const viewsPath = useViewsPath()
const { togglePin, toggleStar, isStarred } = useViewsShelf()
const { types } = useRecordsTypes()
const { byId, ensureUserIds } = useRecordsUsers()
const toast = useToast()

const summary = ref<ViewsSummary | null>(null)
const failed = ref(false)

async function load() {
  failed.value = false
  try {
    const res = await $fetch<ViewsSummary>(`/api/views/${props.view.id}/summary`)
    summary.value = res
    const ids = [...new Set(res.upcoming.flatMap(r => r.assignedTo))]
    if (ids.length > 0) {
      ensureUserIds(ids).catch(() => {
        // Avatars fall back to initials.
      })
    }
  } catch {
    failed.value = true
  }
}

onMounted(load)
watch(() => props.view.id, load)

const to = computed(() => viewsPath(`/${props.view.id}`))
const icon = computed(() => props.view.icon || VIEWS_LAYOUT_META[props.view.layout].icon)
const typeLabel = computed(() => {
  const t = types.value.find(t => t.key === props.view.recordTypeKey)
  return t?.labelSingular || t?.label || props.view.recordTypeKey
})
const layoutLabel = computed(() => VIEWS_LAYOUT_META[props.view.layout].label)

// Status options carry one of the badge colors; anything else draws neutral.
const STATUS_COLORS = new Set(['primary', 'secondary', 'success', 'info', 'warning', 'error'])
function statusColor(color: string | null): string {
  return color && STATUS_COLORS.has(color) ? `var(--ui-${color})` : 'var(--ui-text-dimmed)'
}

function dueLabel(due: string | null): { text: string, overdue: boolean } | null {
  if (!due) return null
  const day = due.slice(0, 10)
  const today = new Date()
  const t = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
  const d = Date.parse(`${day}T00:00:00Z`)
  if (Number.isNaN(d)) return null
  const days = Math.round((d - t) / 86_400_000)
  if (days < 0) return { text: days === -1 ? 'Yesterday' : `${-days} days late`, overdue: true }
  if (days === 0) return { text: 'Today', overdue: false }
  if (days === 1) return { text: 'Tomorrow', overdue: false }
  if (days < 14) return { text: `In ${days} days`, overdue: false }
  return { text: new Date(d).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' }), overdue: false }
}

async function copyLink() {
  try {
    await navigator.clipboard.writeText(new URL(to.value, window.location.origin).toString())
    toast.add({ title: 'Link copied', icon: 'i-lucide-link' })
  } catch {
    toast.add({ color: 'error', title: 'Couldn\'t copy the link' })
  }
}

const menu = computed(() => {
  const arrange = props.canPin
    ? [[
        { label: 'Move earlier', icon: 'i-lucide-arrow-up-left', disabled: props.index === 0, onSelect: () => emit('move', -1) },
        { label: 'Move later', icon: 'i-lucide-arrow-down-right', disabled: props.index === props.count - 1, onSelect: () => emit('move', 1) }
      ]]
    : []
  const unpin = props.canPin
    ? [[{ label: 'Unpin for everyone', icon: 'i-lucide-pin-off', onSelect: () => togglePin(props.view) }]]
    : []
  const starred = isStarred(props.view.id)
  return [[
    { label: starred ? 'Remove star' : 'Star', icon: starred ? 'i-lucide-star-off' : 'i-lucide-star', onSelect: () => toggleStar(props.view) },
    { label: 'Copy link', icon: 'i-lucide-link', onSelect: copyLink }
  ], ...arrange, ...unpin]
})
</script>

<template>
  <UCard
    :ui="{ root: 'flex flex-col h-full', header: 'p-0 sm:p-0', body: 'p-0 sm:p-0 flex-1', footer: 'p-0 sm:p-0' }"
  >
    <template #header>
      <div class="flex items-start gap-3 px-4 pt-3 pb-2">
        <UIcon
          :name="icon"
          class="size-5 mt-0.5 shrink-0 text-(--ui-text-muted)"
        />
        <div class="flex-1 min-w-0">
          <NuxtLink
            :to="to"
            class="block font-semibold text-(--ui-text-highlighted) truncate hover:underline"
          >
            {{ view.name }}
          </NuxtLink>
          <p class="text-xs text-(--ui-text-muted) truncate">
            {{ typeLabel }} · {{ layoutLabel }}<template v-if="view.tabCount > 1">
              · {{ view.tabCount }} tabs
            </template>
          </p>
        </div>
        <UTooltip text="Pinned for everyone">
          <UIcon
            name="i-lucide-pin"
            class="size-4 mt-1.5 shrink-0 text-(--ui-primary)"
            aria-label="Pinned for everyone"
          />
        </UTooltip>
        <UDropdownMenu :items="menu">
          <UButton
            icon="i-lucide-ellipsis"
            variant="ghost"
            color="neutral"
            size="sm"
            :aria-label="`${view.name} options`"
          />
        </UDropdownMenu>
      </div>

      <div
        v-if="summary && summary.statuses.length > 0"
        class="px-4 pb-3"
      >
        <div
          class="flex h-2 gap-0.5 rounded-full overflow-hidden"
          role="img"
          :aria-label="summary.statuses.map(s => `${s.label} ${s.count}`).join(', ')"
        >
          <span
            v-for="s in summary.statuses"
            :key="s.key"
            :style="{ flex: s.count, background: statusColor(s.color) }"
            :class="s.closed ? 'opacity-50' : ''"
          />
        </div>
        <ul class="flex flex-wrap content-start gap-x-3 gap-y-0.5 mt-2 sm:min-h-9 text-xs text-(--ui-text-muted)">
          <li
            v-for="s in summary.statuses"
            :key="s.key"
            class="inline-flex items-center gap-1.5"
          >
            <span
              class="size-2 rounded-full"
              :style="{ background: statusColor(s.color) }"
            />
            {{ s.label }}
            <span class="font-semibold text-(--ui-text)">{{ s.count }}</span>
          </li>
        </ul>
      </div>
      <div
        v-else-if="!summary && !failed"
        class="px-4 pb-3 space-y-2"
      >
        <USkeleton class="h-2 w-full rounded-full" />
        <USkeleton class="h-3 w-2/3" />
      </div>
    </template>

    <div
      v-if="failed"
      class="px-4 py-3 flex items-center gap-2 text-sm text-(--ui-text-muted)"
    >
      Couldn't load this view's records.
      <UButton
        size="xs"
        variant="link"
        color="neutral"
        @click="load"
      >
        Retry
      </UButton>
    </div>
    <ul
      v-else-if="summary && summary.upcoming.length > 0"
      class="py-1 max-sm:hidden"
    >
      <li
        v-for="r in summary.upcoming"
        :key="r.id"
      >
        <NuxtLink
          :to="{ path: to, query: { card: r.id } }"
          class="flex items-center gap-2 px-4 py-1.5 text-sm hover:bg-(--ui-bg-elevated)/50"
        >
          <span class="flex-1 min-w-0 truncate">{{ r.name }}</span>
          <span
            v-if="dueLabel(r.due)"
            class="text-xs shrink-0"
            :class="dueLabel(r.due)!.overdue ? 'text-(--ui-error) font-semibold' : 'text-(--ui-text-muted)'"
          >
            {{ dueLabel(r.due)!.text }}
          </span>
          <UAvatarGroup
            v-if="r.assignedTo.length > 0"
            :max="2"
            size="2xs"
          >
            <UTooltip
              v-for="id in r.assignedTo"
              :key="id"
              :text="byId.get(id)?.name ?? 'Unknown user'"
            >
              <UAvatar v-bind="userAvatarProps({ id, name: byId.get(id)?.name, image: byId.get(id)?.avatarUrl })" />
            </UTooltip>
          </UAvatarGroup>
        </NuxtLink>
      </li>
    </ul>
    <p
      v-else-if="summary"
      class="px-4 py-3 text-sm text-(--ui-text-muted) max-sm:hidden"
    >
      Nothing open here.
    </p>
    <div
      v-else
      class="px-4 py-2 space-y-2 max-sm:hidden"
    >
      <USkeleton
        v-for="n in 3"
        :key="n"
        class="h-4 w-full"
      />
    </div>

    <template #footer>
      <NuxtLink
        :to="to"
        class="flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-(--ui-text-muted) hover:text-(--ui-text-highlighted)"
      >
        Open {{ layoutLabel.toLowerCase() }}
        <UIcon
          name="i-lucide-chevron-right"
          class="size-4"
        />
        <span
          v-if="summary"
          class="ml-auto text-xs font-normal text-(--ui-text-dimmed)"
        >
          {{ summary.total }} {{ summary.total === 1 ? 'record' : 'records' }}
        </span>
      </NuxtLink>
    </template>
  </UCard>
</template>
