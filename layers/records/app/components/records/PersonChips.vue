<script setup lang="ts">
// A people field's value shown without an editor: one avatar chip per person.
import type { RecordsFieldSetting } from '../../utils/field-kinds'

const props = defineProps<{
  field: RecordsFieldSetting
  value: unknown
}>()

const { people } = useRecordsFieldPeople(() => props.field, () => props.value)
</script>

<template>
  <div class="flex flex-wrap items-center gap-1.5 min-h-8">
    <RecordsPersonChip
      v-for="person in people"
      :key="person.id"
      :person="person"
    />
  </div>
</template>
