<script setup lang="ts">
// Puts the person who sent a feedback item in the CRM: a new contact with their
// email address, or their address added to a contact that exists. The address
// links them, so everything they send from it shows on the contact.
const props = defineProps<{
  recordId: string
  name: string
  email: string
  canCreate: boolean
  canLink: boolean
}>()

const emit = defineEmits<{
  saved: []
}>()

const open = defineModel<boolean>('open', { default: false })

const toast = useToast()
const recordsTypePath = useRecordsTypePath()

type Mode = 'new' | 'existing'
const mode = ref<Mode>('new')
const modeItems = [
  { value: 'new', label: 'New contact', icon: 'i-lucide-user-plus' },
  { value: 'existing', label: 'Existing contact', icon: 'i-lucide-contact' }
]

const name = ref('')
const contactId = ref<string | undefined>(undefined)
const busy = ref(false)
const error = ref<string | null>(null)

const searchTerm = ref('')
const results = ref<Array<{ label: string, value: string }>>([])
const searching = ref(false)

async function search(q: string): Promise<void> {
  searching.value = true
  try {
    const res = await $fetch<{ items: Array<{ id: string, name: string }> }>('/api/records/entries/contacts/search', {
      query: { q: q.trim() || undefined, limit: 20 }
    })
    results.value = res.items.map(c => ({ label: c.name, value: c.id }))
  } catch {
    // Keep the previous results on a failed search.
  } finally {
    searching.value = false
  }
}

let timer: ReturnType<typeof setTimeout> | null = null
watch(searchTerm, (q) => {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    search(q)
  }, 250)
})
onBeforeUnmount(() => {
  if (timer) clearTimeout(timer)
})

watch(open, (isOpen) => {
  if (!isOpen) return
  mode.value = props.canCreate ? 'new' : 'existing'
  name.value = props.name
  contactId.value = undefined
  searchTerm.value = ''
  error.value = null
  if (props.canLink) search('')
})

const canSave = computed(() => mode.value === 'new' ? !!name.value.trim() : !!contactId.value)

async function save() {
  if (!canSave.value || busy.value) return
  busy.value = true
  error.value = null
  try {
    const body = mode.value === 'new' ? { name: name.value.trim() } : { contactId: contactId.value }
    const contact = await $fetch<{ id: string, name: string }>(`/api/feedback/items/${props.recordId}/contact`, { method: 'POST', body })
    open.value = false
    toast.add({
      title: mode.value === 'new' ? `Created ${contact.name}` : `Added to ${contact.name}`,
      color: 'success',
      actions: [{ label: 'Open contact', to: recordsTypePath('contacts', contact.id) }]
    })
    emit('saved')
  } catch (e: any) {
    error.value = e?.data?.statusMessage || 'Couldn\'t save the contact.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="Add to contacts"
  >
    <template #body>
      <form
        id="feedback-contact-form"
        class="space-y-5"
        @submit.prevent="save"
      >
        <URadioGroup
          v-if="canCreate && canLink"
          v-model="mode"
          :items="modeItems"
          variant="card"
          indicator="hidden"
          orientation="horizontal"
        />

        <UFormField
          v-if="mode === 'new'"
          required
        >
          <template #label>
            Name <InfoTip :text="`The contact gets ${email}, so everything they send from it shows there.`" />
          </template>
          <UInput
            v-model="name"
            class="w-full"
            autofocus
          />
        </UFormField>

        <UFormField
          v-else
          required
        >
          <template #label>
            Contact <InfoTip :text="`${email} is added to the contact, so everything they send from it shows there.`" />
          </template>
          <USelectMenu
            v-model="contactId"
            v-model:search-term="searchTerm"
            :items="results"
            value-key="value"
            label-key="label"
            ignore-filter
            :loading="searching"
            placeholder="Search contacts…"
            class="w-full"
          />
        </UFormField>

        <UAlert
          v-if="error"
          color="error"
          variant="subtle"
          :title="error"
        />
      </form>
    </template>
    <template #footer>
      <div class="flex justify-end gap-2 w-full">
        <UButton
          label="Cancel"
          color="neutral"
          variant="ghost"
          @click="open = false"
        />
        <UButton
          type="submit"
          form="feedback-contact-form"
          :label="mode === 'new' ? 'Create contact' : 'Add to contact'"
          :loading="busy"
          :disabled="!canSave"
        />
      </div>
    </template>
  </UModal>
</template>
