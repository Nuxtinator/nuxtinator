<script setup lang="ts">
// One view in a landing-page list: its icon and name (the whole row opens
// it), a pin marker when it's pinned for everyone, then its star and a ⋯ menu
// (star, pin for everyone, copy link). The star stays visible once on, and on
// hover or focus otherwise; built-in views can't be starred or pinned.
import type { ViewSummary } from '../../utils/views-types'

const props = defineProps<{
  view: ViewSummary
}>()

const viewsPath = useViewsPath()
const { shelf, isPinned, isStarred, togglePin, toggleStar } = useViewsShelf()
const toast = useToast()

const to = computed(() => viewsPath(`/${props.view.id}`))
const icon = computed(() => props.view.icon || VIEWS_LAYOUT_META[props.view.layout].icon)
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
  <div class="group relative flex items-center gap-3 h-11 px-4 hover:bg-(--ui-bg-elevated)/50 focus-within:bg-(--ui-bg-elevated)/50">
    <UIcon
      :name="icon"
      class="size-5 shrink-0 text-(--ui-text-muted)"
      aria-hidden="true"
    />
    <NuxtLink
      :to="to"
      class="flex flex-1 min-w-0 items-center gap-1.5 text-sm font-medium text-(--ui-text-highlighted) outline-none after:absolute after:inset-0 focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-(--ui-primary)"
    >
      <span class="truncate">{{ view.name }}</span>
      <UIcon
        v-if="pinned"
        name="i-lucide-pin"
        class="size-3.5 shrink-0 text-(--ui-primary)"
        aria-label="Pinned for everyone"
      />
      <UBadge
        v-if="view.builtIn"
        variant="subtle"
        color="neutral"
        size="xs"
        class="leading-none shrink-0"
      >
        Built-in
      </UBadge>
    </NuxtLink>
    <div class="relative z-10 flex items-center">
      <UTooltip
        v-if="!view.builtIn"
        :text="starred ? 'Remove star' : 'Star'"
      >
        <UButton
          icon="i-lucide-star"
          variant="ghost"
          :color="starred ? 'warning' : 'neutral'"
          size="sm"
          :class="starred ? '' : 'text-(--ui-text-dimmed) md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 md:group-focus-within:opacity-100'"
          :aria-label="starred ? `Remove star from ${view.name}` : `Star ${view.name}`"
          :aria-pressed="starred"
          @click="toggleStar(view)"
        />
      </UTooltip>
      <UDropdownMenu :items="menu">
        <UButton
          icon="i-lucide-ellipsis"
          variant="ghost"
          color="neutral"
          size="sm"
          class="md:opacity-0 md:group-hover:opacity-100 md:focus-visible:opacity-100 md:group-focus-within:opacity-100 data-[state=open]:opacity-100"
          :aria-label="`${view.name} options`"
        />
      </UDropdownMenu>
    </div>
  </div>
</template>
