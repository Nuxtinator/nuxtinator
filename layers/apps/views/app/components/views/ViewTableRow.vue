<script setup lang="ts">
// One view in the landing page's "All views" table: icon and name, record
// type, layout, owner and who sees it, then its star and a ⋯ menu (star, pin
// for everyone, copy link). The whole row opens the view; built-in views
// can't be starred or pinned.
import type { ViewSummary } from '../../utils/views-types'

const props = defineProps<{
  view: ViewSummary
  /** The caller owns it: a private view of theirs reads "Private", someone else's "Shared with me". */
  mine: boolean
}>()

const viewsPath = useViewsPath()
const { types } = useRecordsTypes()
const { shelf, isPinned, isStarred, togglePin, toggleStar } = useViewsShelf()
const toast = useToast()

const to = computed(() => viewsPath(`/${props.view.id}`))
const icon = computed(() => props.view.icon || VIEWS_LAYOUT_META[props.view.layout].icon)
const typeLabel = computed(() => {
  const t = types.value.find(t => t.key === props.view.recordTypeKey)
  return t?.labelSingular || t?.label || props.view.recordTypeKey
})
const layoutLabel = computed(() => props.view.tabCount > 1
  ? `${VIEWS_LAYOUT_META[props.view.layout].label} · ${props.view.tabCount} tabs`
  : VIEWS_LAYOUT_META[props.view.layout].label)
const teams = computed(() => props.view.teams.filter(t => !t.archived))
const pinned = computed(() => isPinned(props.view.id))
const starred = computed(() => isStarred(props.view.id))

async function copyLink() {
  try {
    await navigator.clipboard.writeText(new URL(to.value, window.location.origin).toString())
    toast.add({ title: 'Link copied', icon: 'i-lucide-link' })
  } catch {
    toast.add({ color: 'error', title: 'Couldn\'t copy the link' })
  }
}

const menu = computed(() => {
  const own = props.view.builtIn
    ? []
    : [{ label: starred.value ? 'Remove star' : 'Star', icon: starred.value ? 'i-lucide-star-off' : 'i-lucide-star', onSelect: () => toggleStar(props.view) }]
  if (!props.view.builtIn && shelf.value.canPin && props.view.visibility === 'org') {
    own.push({
      label: pinned.value ? 'Unpin for everyone' : 'Pin for everyone',
      icon: pinned.value ? 'i-lucide-pin-off' : 'i-lucide-pin',
      onSelect: () => togglePin(props.view)
    })
  }
  return [...(own.length > 0 ? [own] : []), [{ label: 'Copy link', icon: 'i-lucide-link', onSelect: copyLink }]]
})
</script>

<template>
  <div
    class="group relative grid grid-cols-[1.25rem_minmax(0,1fr)_auto] md:grid-cols-[1.25rem_minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_minmax(0,.9fr)_minmax(0,1.1fr)_auto] items-center gap-x-3 px-4 py-2 min-h-12 md:h-12 md:py-0 text-sm text-(--ui-text-muted) hover:bg-(--ui-bg-elevated)/50 focus-within:bg-(--ui-bg-elevated)/50"
    role="row"
  >
    <span
      class="flex"
      role="cell"
    >
      <UIcon
        :name="icon"
        class="size-5 text-(--ui-text-muted)"
        aria-hidden="true"
      />
    </span>
    <div
      class="min-w-0"
      role="cell"
    >
      <NuxtLink
        :to="to"
        class="flex items-center gap-1.5 min-w-0 font-medium text-(--ui-text-highlighted) outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-(--ui-primary)"
      >
        <span class="truncate">{{ view.name }}</span>
        <UIcon
          v-if="pinned"
          name="i-lucide-pin"
          class="size-3.5 shrink-0 text-(--ui-primary)"
          aria-label="Pinned for everyone"
        />
      </NuxtLink>
      <p class="md:hidden text-xs truncate">
        {{ typeLabel }} · {{ layoutLabel }}
      </p>
    </div>
    <span
      class="hidden md:block truncate"
      role="cell"
    >{{ typeLabel }}</span>
    <span
      class="hidden md:block truncate"
      role="cell"
    >{{ layoutLabel }}</span>
    <span
      class="hidden md:block truncate"
      role="cell"
    >
      <UBadge
        v-if="view.builtIn"
        variant="subtle"
        color="neutral"
        size="xs"
        class="leading-none"
      >Built-in</UBadge>
      <template v-else>{{ view.ownerName }}</template>
    </span>
    <span
      class="hidden md:flex items-center gap-1.5 min-w-0"
      role="cell"
    >
      <template v-if="view.visibility === 'org'">
        <UIcon
          name="i-lucide-users"
          class="size-4 shrink-0"
        />
        Everyone
      </template>
      <template v-else-if="view.visibility === 'teams'">
        <UAvatarGroup
          v-if="teams.length > 0"
          :max="2"
          size="2xs"
        >
          <UAvatar
            v-for="t in teams"
            :key="t.id"
            v-bind="groupAvatarProps(t)"
          />
        </UAvatarGroup>
        <span class="truncate">{{ teams.map(t => t.name).join(', ') || 'Teams' }}</span>
      </template>
      <template v-else>
        {{ view.builtIn || mine ? 'Private' : 'Shared with me' }}
      </template>
    </span>
    <div
      class="relative z-10 flex items-center"
      role="cell"
    >
      <UTooltip
        v-if="!view.builtIn"
        :text="starred ? 'Remove star' : 'Star'"
      >
        <UButton
          icon="i-lucide-star"
          variant="ghost"
          :color="starred ? 'warning' : 'neutral'"
          size="sm"
          :class="starred ? '' : 'text-(--ui-text-dimmed)'"
          :aria-label="starred ? `Remove star from ${view.name}` : `Star ${view.name}`"
          :aria-pressed="starred"
          @click="toggleStar(view)"
        />
      </UTooltip>
      <span
        v-else
        class="size-8"
      />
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
  </div>
</template>
