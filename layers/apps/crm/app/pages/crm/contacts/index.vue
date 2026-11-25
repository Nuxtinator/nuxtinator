<script setup lang="ts">
// The contacts list, rendered by the records list view without its type
// switcher — the CRM app is contacts only.
definePageMeta({ middleware: 'auth' })

const { types } = useRecordsTypes()

useHead({ title: () => types.value.find(t => t.key === 'contacts')?.label ?? 'Contacts' })
</script>

<template>
  <RecordsListView
    type-key="contacts"
    :switcher="false"
  />
</template>
