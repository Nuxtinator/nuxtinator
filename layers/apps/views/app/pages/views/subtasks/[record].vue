<script setup lang="ts">
// A record's board (what sits under it). Opened with a board link token
// (Copy link), it looks up the board's trail and tabs and moves to the
// board's full address. The view itself is ViewsViewPanel.
import type { ViewDetail } from '../../../utils/views-types'

definePageMeta({ middleware: 'auth' })

const route = useRoute()
const router = useRouter()
const viewsPath = useViewsPath()
const param = computed(() => String(route.params.record ?? ''))
const link = computed(() => viewsParseBoardLink(param.value))

watch(link, async (l) => {
  if (!l) return
  const viewId = viewsSubtasksViewId(l.recordId)
  const query: Record<string, string> = {}
  try {
    const view = await $fetch<ViewDetail>(`/api/views/${viewId}`)
    if (l.from) {
      query.from = l.from
      const above = view.trail.map(crumb => crumb.id.slice(viewsSubtasksViewId('').length))
      if (l.depth > 0) query.path = above.slice(-l.depth).join(',')
    }
    const tab = l.tab === null ? undefined : view.tabs[l.tab]
    if (tab) query.tab = tab.id
  } catch {
    // The board shows why it can't open.
  }
  await router.replace({ path: viewsPath(`/subtasks/${l.recordId}`), query })
}, { immediate: true })

useHead({ title: 'View' })
</script>

<template>
  <ViewsViewPanel
    v-if="!link"
    :view-id="viewsSubtasksViewId(param)"
  />
</template>
