<script setup lang="ts">
// A contact's detail page, rendered by the records detail view.
definePageMeta({ middleware: 'auth' })

const route = useRoute()
const recordId = computed(() => String(route.params.id ?? ''))
const { types } = useRecordsTypes()

useHead({ title: () => types.value.find(t => t.key === 'contacts')?.labelSingular ?? 'Contact' })
</script>

<template>
  <RecordsDetailView
    type-key="contacts"
    :record-id="recordId"
  />
</template>
