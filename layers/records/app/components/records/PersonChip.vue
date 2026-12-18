<script setup lang="ts">
// One person a people field names, as an avatar chip: their name, linked when
// it's a contact the viewer can open, and a remove × when the field is editable.
import type { RecordsFieldPerson } from '../../composables/useRecordsFieldPeople'

defineProps<{
  person: RecordsFieldPerson
  removable?: boolean
}>()

const emit = defineEmits<{
  remove: []
}>()
</script>

<template>
  <UBadge
    color="neutral"
    variant="subtle"
  >
    <UAvatar
      v-bind="recordsPersonAvatarProps(person.id, person)"
      size="3xs"
    />
    <NuxtLink
      v-if="person.url"
      :to="person.url"
      class="hover:underline"
    >{{ person.name }}</NuxtLink>
    <template v-else>
      {{ person.name }}
    </template>
    <button
      v-if="removable"
      type="button"
      :aria-label="`Remove ${person.name}`"
      class="-me-0.5 rounded-sm text-(--ui-text-dimmed) hover:text-(--ui-text)"
      @click="emit('remove')"
    >
      <UIcon
        name="i-lucide-x"
        class="size-3.5 block"
      />
    </button>
  </UBadge>
</template>
