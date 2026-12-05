<script setup lang="ts">
// The project list: each project with a count of items needing the caller
// (New, or answered since they last looked) and a team icon when it's
// limited to teams.
import type { FeedbackProject } from '../../utils/feedback-types'

defineProps<{
  projects: FeedbackProject[]
  selectedId: string | null
}>()

const emit = defineEmits<{
  select: [projectId: string]
}>()

function attention(p: FeedbackProject): number {
  return Math.max(p.counts.new, p.counts.unread)
}
</script>

<template>
  <nav class="flex flex-col gap-1">
    <NuxtLink
      v-for="p in projects"
      :key="p.id"
      :to="`/feedback/projects/${p.id}`"
      class="flex items-center gap-3 px-3 py-2 rounded-md text-sm transition-colors text-left"
      :class="selectedId === p.id
        ? 'bg-(--ui-bg-accented) text-(--ui-text-highlighted) font-medium'
        : 'text-(--ui-text-muted) hover:bg-(--ui-bg-accented) hover:text-(--ui-text)'"
      :aria-current="selectedId === p.id ? 'page' : undefined"
      @click="emit('select', p.id)"
    >
      <UIcon
        name="i-lucide-inbox"
        class="size-5 shrink-0"
      />
      <span class="flex-1 truncate">{{ p.name }}</span>
      <UIcon
        v-if="p.visibility === 'teams'"
        name="i-lucide-users"
        class="size-4 shrink-0 text-(--ui-text-dimmed)"
        :aria-label="`Only ${p.teams.map(t => t.name).join(', ')}`"
        :title="`Only ${p.teams.map(t => t.name).join(', ')}`"
      />
      <UBadge
        v-if="attention(p) > 0"
        color="primary"
        variant="soft"
        size="sm"
        :aria-label="`${attention(p)} need attention`"
        :title="`${attention(p)} new or answered since you last looked`"
      >
        {{ attention(p) > 99 ? '99+' : attention(p) }}
      </UBadge>
    </NuxtLink>
  </nav>
</template>
