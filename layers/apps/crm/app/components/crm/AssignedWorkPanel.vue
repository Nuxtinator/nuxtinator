<script setup lang="ts">
// On a contact's page: the records the caller can see that name the contact
// in a people field (tasks and deliverables assigned to them), open ones
// first, finished ones behind a toggle. Shows nothing when there are none.

interface Assignment {
  id: string
  typeKey: string
  typeLabel: string
  name: string
  status: { key: string, label: string, color: string | null } | null
  closed: boolean
  due: string | null
}

const props = defineProps<{ recordId: string, recordType?: string }>()

const recordsTypePath = useRecordsTypePath()

const items = ref<Assignment[]>([])
const showDone = ref(false)

async function load() {
  try {
    const res = await $fetch<{ items: Assignment[] }>(`/api/records/people/${props.recordId}/assigned`)
    items.value = res.items
  } catch {
    items.value = []
  }
}
watch(() => props.recordId, load, { immediate: true })

const open = computed(() => items.value.filter(i => !i.closed))
const done = computed(() => items.value.filter(i => i.closed))
const shown = computed(() => showDone.value ? [...open.value, ...done.value] : open.value)

const BADGE_COLORS = new Set(['primary', 'secondary', 'success', 'info', 'warning', 'error', 'neutral'])
type BadgeColor = 'primary' | 'secondary' | 'success' | 'info' | 'warning' | 'error' | 'neutral'
function statusColor(item: Assignment): BadgeColor {
  const color = item.status?.color
  return !item.closed && color && BADGE_COLORS.has(color) ? color as BadgeColor : 'neutral'
}

function dueLabel(due: string): string {
  const d = new Date(due)
  return Number.isNaN(d.getTime()) ? due : d.toLocaleDateString()
}
</script>

<template>
  <section
    v-if="items.length > 0"
    class="space-y-2"
  >
    <div class="flex items-center gap-2 px-1">
      <h2 class="text-xs font-semibold uppercase tracking-wide text-(--ui-text-muted) flex-1">
        Assigned work
      </h2>
      <UButton
        v-if="done.length > 0"
        :label="showDone ? 'Hide done' : `Show ${done.length} done`"
        color="neutral"
        variant="link"
        size="xs"
        @click="showDone = !showDone"
      />
    </div>
    <div
      v-if="shown.length > 0"
      class="border border-(--ui-border) rounded-lg divide-y divide-(--ui-border) bg-(--ui-bg)"
    >
      <div
        v-for="item in shown"
        :key="item.id"
        class="px-4 py-3 space-y-1"
      >
        <div class="flex items-center gap-2 min-w-0">
          <NuxtLink
            :to="recordsTypePath(item.typeKey, item.id)"
            class="font-medium text-sm truncate flex-1"
            :class="item.closed ? 'text-(--ui-text-muted)' : 'text-(--ui-text-highlighted)'"
          >
            {{ item.name }}
          </NuxtLink>
          <UBadge
            v-if="item.status"
            :label="item.status.label"
            :color="statusColor(item)"
            size="sm"
            variant="subtle"
          />
        </div>
        <div class="flex items-center gap-2 text-xs text-(--ui-text-muted) min-w-0">
          <span class="shrink-0">{{ item.typeLabel }}</span>
          <span
            v-if="item.due"
            class="flex items-center gap-1 shrink-0"
          >
            · <UIcon
              name="i-lucide-calendar"
              class="size-3.5"
            /> {{ dueLabel(item.due) }}
          </span>
        </div>
      </div>
    </div>
    <p
      v-else
      class="px-1 text-sm text-(--ui-text-muted)"
    >
      Nothing open.
    </p>
  </section>
</template>
