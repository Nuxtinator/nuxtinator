<script setup lang="ts">
definePageMeta({
  layout: 'admin',
  middleware: ['auth', 'admin']
})

useHead({ title: 'Records' })
</script>

<template>
  <RecordsSettingsCatalogPage />
</template>
