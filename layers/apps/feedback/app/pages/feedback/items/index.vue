<script setup lang="ts">
// Feedback items live in their projects' inboxes.
definePageMeta({ middleware: 'auth' })
await navigateTo('/feedback', { replace: true })
</script>

<template>
  <div />
</template>
