<script setup lang="ts">
definePageMeta({ middleware: 'auth' })

useHead({ title: 'Record permissions' })
</script>

<template>
  <RecordsSettingsPermissionsPage />
</template>
