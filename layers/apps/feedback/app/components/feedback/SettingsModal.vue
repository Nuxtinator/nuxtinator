<script setup lang="ts">
// Org-wide feedback settings: who hears about new feedback in a project that
// hasn't chosen its own recipients.
import type { FeedbackBoardUser } from '../../utils/feedback-types'

const open = defineModel<boolean>('open', { default: false })
const toast = useToast()

const userIds = ref<string[]>([])
const users = ref<FeedbackBoardUser[]>([])
const busy = ref(false)

watch(open, async (isOpen) => {
  if (!isOpen) return
  try {
    const [settings, people] = await Promise.all([
      $fetch<{ user_ids: string[] }>('/api/feedback/notify-settings'),
      $fetch<{ users: FeedbackBoardUser[] }>('/api/feedback/assignees').catch(() => ({ users: [] }))
    ])
    userIds.value = settings.user_ids
    users.value = people.users
  } catch (e: any) {
    toast.add({ title: 'Couldn\'t load the settings', description: e?.data?.statusMessage, color: 'error' })
  }
})

const items = computed(() => {
  const candidates = users.value.map(u => ({ id: u.id, label: u.display_name || 'Unnamed user' }))
  const known = new Set(candidates.map(u => u.id))
  return [...candidates, ...userIds.value.filter(id => !known.has(id)).map(id => ({ id, label: 'Removed user' }))]
})

async function save() {
  busy.value = true
  try {
    const res = await $fetch<{ user_ids: string[] }>('/api/feedback/notify-settings', {
      method: 'PUT',
      body: { user_ids: userIds.value }
    })
    userIds.value = res.user_ids
    open.value = false
    toast.add({ title: 'Settings saved', color: 'success' })
  } catch (e: any) {
    toast.add({ title: 'Save failed', description: e?.data?.statusMessage, color: 'error' })
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="Feedback settings"
  >
    <template #body>
      <div class="space-y-5">
        <UFormField>
          <template #label>
            Default notification recipients
            <InfoTip text="These people get the daily digest of new feedback for any project that hasn't chosen its own recipients. Leave empty to notify no one by default." />
          </template>
          <USelectMenu
            v-model="userIds"
            :items="items"
            value-key="id"
            label-key="label"
            multiple
            :search-input="{ placeholder: 'Search people…' }"
            placeholder="No default recipients"
            class="w-full"
          />
        </UFormField>
      </div>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2 w-full">
        <UButton
          color="neutral"
          variant="ghost"
          @click="open = false"
        >
          Cancel
        </UButton>
        <UButton
          :loading="busy"
          @click="save"
        >
          Save
        </UButton>
      </div>
    </template>
  </UModal>
</template>
