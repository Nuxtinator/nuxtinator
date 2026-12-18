<script setup lang="ts">
// The link from a task's list of subtasks to the board of them. Shown in the
// list's heading on the record's details (registered in
// plugins/register-views-ui.ts). On that board itself the details cover the
// board, so the link closes them.
import type { RouteLocationRaw } from 'vue-router'

const props = defineProps<{
  recordId: string
  recordType: string
}>()

const route = useRoute()
const { boardRoute } = useViewsSubtasksBoard()

const to = computed<RouteLocationRaw>(() => {
  if (route.params.record !== props.recordId) return boardRoute(props.recordId)
  const query = { ...route.query }
  delete query.card
  return { path: route.path, query }
})
</script>

<template>
  <UButton
    :to="to"
    icon="i-lucide-kanban"
    color="neutral"
    variant="ghost"
    size="xs"
  >
    Board
  </UButton>
</template>
