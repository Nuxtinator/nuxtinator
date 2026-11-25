<script setup lang="ts">
// A record type's list in the records app.
definePageMeta({ middleware: 'auth' })

const route = useRoute()
const typeKey = computed(() => String(route.params.type ?? ''))
const { types } = useRecordsTypes()

useHead({ title: () => types.value.find(t => t.key === typeKey.value)?.label ?? 'Records' })
</script>

<template>
  <RecordsListView :type-key="typeKey" />
</template>
