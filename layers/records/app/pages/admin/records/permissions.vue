<script setup lang="ts">
definePageMeta({
  layout: 'admin',
  middleware: ['auth', 'admin']
})

useHead({ title: 'Record permissions' })
</script>

<template>
  <RecordsSettingsPermissionsPage />
</template>
