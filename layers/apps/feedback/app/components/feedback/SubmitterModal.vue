<script setup lang="ts">
// Corrects who sent a feedback item: their name and email address. A person is
// one address, so a change reaches every item they sent, and an address
// someone else already sent feedback from moves this item to that person.
const props = defineProps<{
  recordId: string
}>()

const emit = defineEmits<{
  saved: []
}>()

const open = defineModel<boolean>('open', { default: false })

const toast = useToast()
const { info, load } = useFeedbackItem(() => props.recordId)
const who = computed(() => info.value?.submitter ?? null)

const form = ref({ name: '', email: '' })
const busy = ref(false)
const error = ref<string | null>(null)

watch(open, (isOpen) => {
  if (!isOpen) return
  form.value = { name: who.value?.name ?? '', email: who.value?.email ?? '' }
  error.value = null
})

const canSave = computed(() => !!(form.value.name.trim() || form.value.email.trim()))
const others = computed(() => who.value?.id && who.value.email ? (who.value.itemCount ?? 1) - 1 : 0)

async function save() {
  if (!canSave.value || busy.value) return
  busy.value = true
  error.value = null
  const name = form.value.name.trim()
  const email = form.value.email.trim()
  try {
    const res = await $fetch<{ outcome: 'updated' | 'linked' | 'detached' }>(`/api/feedback/items/${props.recordId}/submitter`, {
      method: 'PATCH',
      body: { name, email }
    })
    open.value = false
    toast.add({
      color: 'success',
      ...(res.outcome === 'linked'
        ? { title: `Moved to ${name || email}`, description: 'They already sent feedback from that address.' }
        : res.outcome === 'detached'
          ? { title: 'Removed the email address from this item' }
          : { title: 'Saved' })
    })
    emit('saved')
    await load(true)
  } catch (e: any) {
    error.value = e?.data?.statusMessage || 'The change wasn\'t saved.'
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    title="Who sent this"
  >
    <template #body>
      <form
        id="feedback-submitter-form"
        class="space-y-5"
        @submit.prevent="save"
      >
        <UFormField label="Name">
          <UInput
            v-model="form.name"
            :maxlength="100"
            autocomplete="off"
            autofocus
            class="w-full"
          />
        </UFormField>
        <UFormField>
          <template #label>
            Email
            <InfoTip text="Messages to them go to this address, with a link to their feedback page. Changing it gives them a new link." />
          </template>
          <UInput
            v-model="form.email"
            type="email"
            autocomplete="off"
            class="w-full"
          />
        </UFormField>
        <p
          v-if="others > 0"
          class="text-sm text-(--ui-text-muted)"
        >
          This changes them on the {{ others }} other item{{ others === 1 ? '' : 's' }} they sent too.
        </p>
        <UAlert
          v-if="error"
          color="error"
          :title="error"
        />
      </form>
    </template>
    <template #footer>
      <div class="ml-auto flex gap-2">
        <UButton
          color="neutral"
          variant="ghost"
          @click="open = false"
        >
          Cancel
        </UButton>
        <UButton
          type="submit"
          form="feedback-submitter-form"
          :loading="busy"
          :disabled="!canSave"
        >
          Save
        </UButton>
      </div>
    </template>
  </UModal>
</template>
