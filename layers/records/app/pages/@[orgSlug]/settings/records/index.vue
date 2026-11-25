<script setup lang="ts">
definePageMeta({ middleware: 'auth' })

useHead({ title: 'Records' })
</script>

<template>
  <RecordsSettingsCatalogPage />
</template>
