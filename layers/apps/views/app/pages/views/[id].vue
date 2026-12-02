<script setup lang="ts">
// One open view, full page. The view itself is ViewsViewPanel.
definePageMeta({
  middleware: [
    'auth',
    // A record's board lives at /views/subtasks/<record id>.
    (to) => {
      const id = String(to.params.id ?? '')
      const board = 'builtin.subtasks.'
      if (!id.startsWith(board)) return
      return navigateTo({
        path: to.path.replace(/[^/]*$/, `subtasks/${id.slice(board.length)}`),
        query: to.query,
        hash: to.hash
      }, { replace: true })
    }
  ]
})

const route = useRoute()
const viewId = computed(() => String(route.params.id ?? ''))

useHead({ title: 'View' })
</script>

<template>
  <ViewsViewPanel :view-id="viewId" />
</template>
