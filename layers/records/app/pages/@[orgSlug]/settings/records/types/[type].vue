<script setup lang="ts">
definePageMeta({ middleware: 'auth' })

const route = useRoute()
const typeKey = computed(() => String(route.params.type ?? ''))
const { types } = useRecordsTypes()

useHead({ title: () => types.value.find(t => t.key === typeKey.value)?.label ?? 'Record type' })
</script>

<template>
  <RecordsSettingsTypePage :type-key="typeKey" />
</template>
