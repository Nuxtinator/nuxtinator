<script setup lang="ts">
// Writes to the person who sent a feedback item, inside the conversation's
// composer: rich text with pictures, sent by email with a link to their
// feedback page. "Wait for their reply" (on by default) puts the item in
// Pending until they answer; "Mark as done" closes it instead, for telling
// them what was done. Only the button sends: an email can't be taken back, so
// no keyboard shortcut does. "Save draft" keeps the reply on the item for the
// team (an AI app saves one through MCP): a saved draft opens in the box, with
// who wrote it, and brings the Reply tab forward; sending it removes it.
const props = defineProps<{
  recordId: string
  recordType: string
}>()

const emit = defineEmits<{
  sent: []
  activate: []
}>()

const editingWho = ref(false)

const toast = useToast()
const confirmAction = useConfirm()
const { hasPermission } = usePermissions()
const { info, error: infoError, load } = useFeedbackItem(() => props.recordId)
watch(() => props.recordId, () => load(), { immediate: true })

interface MessageBox {
  value: () => string
  empty: boolean
  uploading: boolean
}

const box = ref<MessageBox | null>(null)
// Bumped after a send, so a fresh, empty box replaces the sent one.
const boxKey = ref(0)
const wait = ref(true)
const done = ref(false)
watch(wait, (on) => {
  if (on) done.value = false
})
watch(done, (on) => {
  if (on) wait.value = false
})
const sending = ref(false)
const error = ref<string | null>(null)
const imageUploadUrl = computed(() => `/api/records/entries/${props.recordType}/${props.recordId}/images`)
const canSend = computed(() => !!box.value && !box.value.empty && !box.value.uploading && !sending.value)

interface FeedbackDraft {
  markdown: string
  then: 'pending' | 'done' | null
  authorName: string
  clientName: string | null
  updatedAt: string
  images: Array<{ id: string, name: string, mime: string, size: number, url: string }>
}

const draft = ref<FeedbackDraft | null>(null)
const savingDraft = ref(false)

// Puts the saved draft (or an empty box) in the editor, with what sending does.
function showDraft(next: FeedbackDraft | null) {
  draft.value = next
  boxKey.value++
  done.value = next?.then === 'done'
  wait.value = next ? next.then === 'pending' : true
  if (next) emit('activate')
}

async function loadDraft() {
  try {
    const res = await $fetch<{ draft: FeedbackDraft | null }>(`/api/feedback/items/${props.recordId}/draft`)
    showDraft(res.draft)
  } catch {
    // Without its draft the box starts empty.
  }
}
watch(() => props.recordId, loadDraft, { immediate: true })

const draftBy = computed(() => {
  const d = draft.value
  if (!d) return ''
  return d.clientName ? `Draft by ${d.clientName} for ${d.authorName}` : `Draft by ${d.authorName}`
})

async function saveDraft() {
  if (!canSend.value || !canWrite.value || savingDraft.value) return
  const text = box.value!.value()
  if (!text) return
  savingDraft.value = true
  error.value = null
  try {
    const res = await $fetch<{ draft: FeedbackDraft | null }>(`/api/feedback/items/${props.recordId}/draft`, {
      method: 'PUT',
      body: { body: text, wait: wait.value, done: done.value }
    })
    draft.value = res.draft
    toast.add({ title: 'Draft saved', description: 'Nothing was sent.', color: 'success' })
  } catch (e: any) {
    error.value = e?.data?.statusMessage || 'The draft wasn\'t saved.'
  } finally {
    savingDraft.value = false
  }
}

async function discardDraft() {
  if (!await confirmAction({ title: 'Discard this draft?', confirmLabel: 'Discard' })) return
  try {
    await $fetch(`/api/feedback/items/${props.recordId}/draft`, { method: 'DELETE' })
    showDraft(null)
  } catch (e: any) {
    toast.add({ title: 'Couldn\'t discard the draft', description: e?.data?.statusMessage, color: 'error' })
  }
}

const who = computed(() => info.value?.submitter ?? null)
const firstName = computed(() => (who.value?.name || '').trim().split(/\s+/)[0] || 'them')
const canWrite = computed(() => hasPermission('feedback.write') && !!who.value?.email)

async function send() {
  if (!canSend.value || !canWrite.value) return
  const text = box.value!.value()
  if (!text) return
  sending.value = true
  error.value = null
  const marking = done.value
  try {
    await $fetch(`/api/feedback/items/${props.recordId}/messages`, {
      method: 'POST',
      body: { body: text, wait: wait.value, done: marking, fromDraft: !!draft.value }
    })
    draft.value = null
    boxKey.value++
    toast.add({
      title: `Sent to ${who.value?.name || who.value?.email}`,
      description: marking ? 'Marked as done.' : wait.value ? 'Moved to Pending until they reply.' : undefined,
      color: 'success'
    })
    if (marking) {
      fireConfetti()
      done.value = false
      wait.value = true
    }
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
    {{ info.creator ? `${info.creator.name || 'A team member'} added this item${info.source === 'mcp' ? ' via MCP' : ''}` : 'The team added this item' }}, so there's no one to write to. Add an internal note instead.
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
  <div
    v-else
    class="p-2 space-y-2"
  >
    <div
      v-if="draft"
      class="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-xs text-(--ui-text-muted)"
    >
      <UIcon
        :name="draft.clientName ? 'i-lucide-sparkles' : 'i-lucide-file-pen-line'"
        class="size-3.5 shrink-0"
      />
      <span class="font-medium text-(--ui-text-toned)">{{ draftBy }}</span>
      <span>· <RelativeTime :value="draft.updatedAt" /> · not sent yet</span>
      <UButton
        class="ms-auto"
        size="xs"
        color="neutral"
        variant="ghost"
        icon="i-lucide-trash-2"
        @click="discardDraft"
      >
        Discard
      </UButton>
    </div>
    <RecordsFieldsRichTextField
      ref="box"
      :key="boxKey"
      :model-value="draft?.markdown ?? ''"
      :images="draft?.images ?? []"
      composer
      :placeholder="`Write to ${firstName}…`"
      :image-upload-url="imageUploadUrl"
    />
    <div class="flex flex-wrap items-center gap-x-4 gap-y-2">
      <UCheckbox
        v-model="wait"
        :label="`Wait for ${firstName === 'them' ? 'their' : `${firstName}'s`} reply · moves to Pending`"
      />
      <UCheckbox
        v-model="done"
        label="Mark as done"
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
        color="neutral"
        variant="outline"
        icon="i-lucide-save"
        :loading="savingDraft"
        :disabled="!canSend || !canWrite"
        @click="saveDraft"
      >
        Save draft
      </UButton>
      <UButton
        size="sm"
        icon="i-lucide-send"
        :loading="sending"
        :disabled="!canSend || !canWrite"
        @click="send"
      >
        Email {{ firstName === 'them' ? (who?.email ?? 'them') : firstName }}
      </UButton>
    </div>
    <UAlert
      v-if="error"
      color="error"
      :title="error"
    />
  </div>
</template>
