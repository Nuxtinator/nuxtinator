<script setup lang="ts">
// On a CRM contact's page: the feedback sent from any of the contact's email
// addresses, newest first, finished items last. Shows nothing to a caller
// without feedback access, or when the contact has sent none.
import { FEEDBACK_STATUSES, FEEDBACK_TYPES, type FeedbackContactItem } from '../../utils/feedback-types'

const props = defineProps<{ recordId: string, recordType?: string }>()

const { hasPermission } = usePermissions()
const recordsTypePath = useRecordsTypePath()

const items = ref<FeedbackContactItem[]>([])

async function load() {
  if (!hasPermission('feedback.read')) return
  try {
    const res = await $fetch<{ items: FeedbackContactItem[] }>(`/api/feedback/contacts/${props.recordId}/items`)
    items.value = res.items
  } catch {
    items.value = []
  }
}
watch(() => props.recordId, load, { immediate: true })

const sorted = computed(() => [
  ...items.value.filter(i => !i.closedAt),
  ...items.value.filter(i => i.closedAt)
])

function statusOf(item: FeedbackContactItem) {
  return FEEDBACK_STATUSES[item.status ?? ''] ?? { label: item.status ?? 'Open', color: 'neutral' as const }
}
</script>

<template>
  <section
    v-if="sorted.length > 0"
    class="space-y-2"
  >
    <h2 class="px-1 text-xs font-semibold uppercase tracking-wide text-(--ui-text-muted)">
      Feedback
    </h2>
    <div class="border border-(--ui-border) rounded-lg divide-y divide-(--ui-border) bg-(--ui-bg)">
      <div
        v-for="item in sorted"
        :key="item.id"
        class="px-4 py-3 space-y-1"
      >
        <div class="flex items-center gap-2 min-w-0">
          <NuxtLink
            :to="recordsTypePath('feedback', item.id)"
            class="font-medium text-sm truncate flex-1"
            :class="item.closedAt ? 'text-(--ui-text-muted)' : 'text-(--ui-text-highlighted)'"
          >
            {{ item.name || 'Untitled feedback' }}
          </NuxtLink>
          <UBadge
            :label="statusOf(item).label"
            :color="item.closedAt ? 'neutral' : statusOf(item).color"
            size="sm"
            variant="subtle"
          />
          <RelativeTime
            :value="item.createdAt"
            class="text-xs text-(--ui-text-dimmed) shrink-0"
          />
        </div>
        <div class="flex items-center gap-2 text-xs text-(--ui-text-muted) min-w-0">
          <span
            v-if="item.type && FEEDBACK_TYPES[item.type]"
            class="shrink-0"
          >{{ FEEDBACK_TYPES[item.type]!.label }} ·</span>
          <span class="truncate">{{ item.projectName }}</span>
        </div>
      </div>
    </div>
  </section>
</template>
