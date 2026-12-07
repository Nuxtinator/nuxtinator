<script setup lang="ts">
// Writes to the person who sent a feedback item, inside the conversation's
// composer: the message goes by email with a link to their feedback page, and
// "Wait for their reply" (on by default) puts the item in Pending until they
// answer. Only the button sends: an email can't be taken back, so no keyboard
// shortcut does.
const props = defineProps<{
  recordId: string
  recordType: string
}>()

const emit = defineEmits<{
  sent: []
}>()

const editingWho = ref(false)

const toast = useToast()
const { hasPermission } = usePermissions()
const { info, error: infoError, load } = useFeedbackItem(() => props.recordId)
watch(() => props.recordId, () => load(), { immediate: true })

const body = ref('')
const wait = ref(true)
const sending = ref(false)
const error = ref<string | null>(null)

const who = computed(() => info.value?.submitter ?? null)
const firstName = computed(() => (who.value?.name || '').trim().split(/\s+/)[0] || 'them')
const canWrite = computed(() => hasPermission('feedback.write') && !!who.value?.email)

async function send() {
  const text = body.value.trim()
  if (!text || sending.value || !canWrite.value) return
  sending.value = true
  error.value = null
  try {
    await $fetch(`/api/feedback/items/${props.recordId}/messages`, {
      method: 'POST',
      body: { body: text, wait: wait.value }
    })
    body.value = ''
    toast.add({
      title: `Sent to ${who.value?.name || who.value?.email}`,
      description: wait.value ? 'Moved to Pending until they reply.' : undefined,
      color: 'success'
    })
    emit('sent')
  } catch (e: any) {
    error.value = e?.data?.statusMessage || 'The message wasn\'t sent.'
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <div
    v-if="!info"
    class="px-3 py-3 text-sm"
    :class="infoError ? 'text-(--ui-error)' : 'text-(--ui-text-muted)'"
  >
    {{ infoError ? 'This item didn\'t load, so you can\'t write to them yet. Reload the page to try again.' : 'Loading…' }}
  </div>
  <div
    v-else-if="!who"
    class="px-3 py-3 text-sm text-(--ui-text-muted)"
  >
    The team added this item, so there's no one to write to. Add an internal note instead.
  </div>
  <div
    v-else-if="!who.email"
    class="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-3 text-sm text-(--ui-text-muted)"
  >
    <span>{{ who.name || 'This person' }} left no email address, so there's no way to write to them. Add an internal note instead.</span>
    <UButton
      v-if="hasPermission('feedback.write')"
      size="xs"
      color="neutral"
      variant="outline"
      icon="i-lucide-mail-plus"
      @click="editingWho = true"
    >
      Add their email
    </UButton>
    <FeedbackSubmitterModal
      v-model:open="editingWho"
      :record-id="recordId"
      @saved="emit('sent')"
    />
  </div>
  <div
    v-else-if="!hasPermission('feedback.write')"
    class="px-3 py-3 text-sm text-(--ui-text-muted)"
  >
    You can't write to the people who send feedback here.
  </div>
  <div v-else>
    <UTextarea
      v-model="body"
      :placeholder="`Write to ${firstName}…`"
      :rows="3"
      autoresize
      :maxrows="16"
      variant="none"
      class="w-full"
      :ui="{ base: 'px-3 py-2.5' }"
      :aria-label="`Message to ${who?.name || who?.email || 'them'}`"
    />
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2 border-t border-(--ui-border)">
      <UCheckbox
        v-model="wait"
        :label="`Wait for ${firstName === 'them' ? 'their' : `${firstName}'s`} reply · moves to Pending`"
      />
      <span
        class="text-xs text-(--ui-text-muted) min-w-0 truncate"
        :title="`Emails ${who?.email} with a link to their open feedback`"
      >
        Emails {{ who?.email }} · only the button sends
      </span>
      <UButton
        class="ms-auto"
        size="sm"
        icon="i-lucide-send"
        :loading="sending"
        :disabled="!body.trim() || !canWrite"
        @click="send"
      >
        Email {{ firstName === 'them' ? (who?.email ?? 'them') : firstName }}
      </UButton>
    </div>
    <UAlert
      v-if="error"
      color="error"
      :title="error"
      class="m-3 mt-0"
    />
  </div>
</template>
