<script setup lang="ts">
// One group of views on the landing page (Everyone, Teams, Private, Shared
// with me): a card with the group's name and count, a "+" that creates a view
// for that group when `addLabel` is given, and its views by name.
import type { ViewSummary } from '../../utils/views-types'

defineProps<{
  title: string
  icon: string
  views: ViewSummary[]
  loading?: boolean
  /** The "+" button's label; no button without it. */
  addLabel?: string
  empty?: string
}>()

defineEmits<{
  add: []
}>()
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
        >{{ views.length }}</span>
        <UButton
          v-if="addLabel"
          icon="i-lucide-plus"
          variant="ghost"
          color="neutral"
          size="sm"
          class="ml-auto"
          :aria-label="addLabel"
          @click="$emit('add')"
        />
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
      v-else-if="views.length > 0"
      class="divide-y divide-(--ui-border)"
    >
      <li
        v-for="view in views"
        :key="view.id"
      >
        <ViewsViewListRow :view="view" />
      </li>
    </ul>
    <p
      v-else
      class="px-4 py-3 text-sm text-(--ui-text-muted)"
    >
      {{ empty }}
    </p>
  </UCard>
</template>
