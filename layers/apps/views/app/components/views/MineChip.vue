<script setup lang="ts">
// The viewer's avatar with how many open tasks under a card are theirs, beside
// the card's subtasks progress.
defineProps<{
  count: number
}>()

const { user } = useAuth()
const { byId } = useRecordsUsers()
const me = computed(() => {
  const id = (user.value as { id?: string } | null)?.id ?? ''
  return { id, name: byId.value.get(id)?.name, image: byId.value.get(id)?.avatarUrl }
})
</script>

<template>
  <span
    class="inline-flex items-center gap-1 shrink-0 h-[18px] ps-0.5 pe-1.5 rounded-full bg-(--ui-primary)/10 text-(--ui-primary) text-[11px] font-semibold tabular-nums"
    :title="`${count} open ${count === 1 ? 'task' : 'tasks'} assigned to you`"
  >
    <UAvatar
      v-bind="userAvatarProps(me)"
      size="3xs"
    />
    {{ count }}
  </span>
</template>
