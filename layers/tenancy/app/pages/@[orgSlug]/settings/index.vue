<script setup lang="ts">
import { validateSlug } from '#core/app/utils/slug'

definePageMeta({
  middleware: 'auth'
})

const route = useRoute()
const orgSlug = computed(() => route.params.orgSlug as string)

const { data: org, pending } = await useFetch<{
  id: string
  slug: string
  name: string
  member_count: number
  perms: string[]
}>(() => `/api/o/${orgSlug.value}`, {
  watch: [orgSlug],
  key: () => `org-settings-detail-${orgSlug.value}`
})

const formName = ref('')
const formSlug = ref('')
const saving = ref(false)
const saveErr = ref('')
const saveOk = ref('')

const slugModalOpen = ref(false)
const slugConfirm = ref('')
const newSlug = computed(() => formSlug.value.trim())
const slugConfirmed = computed(() => slugConfirm.value.trim() === newSlug.value)

watch(org, (next) => {
  if (next) {
    formName.value = next.name
    formSlug.value = next.slug
  }
}, { immediate: true })

// A new slug breaks every link to the org, so it is saved only from the dialog.
function submit() {
  if (newSlug.value === org.value?.slug) return save()
  saveOk.value = ''
  saveErr.value = validateSlug(newSlug.value) ?? ''
  if (saveErr.value) return
  slugConfirm.value = ''
  slugModalOpen.value = true
}

async function confirmSlug() {
  if (!slugConfirmed.value || saving.value) return
  await save()
  slugModalOpen.value = false
}

async function save() {
  saving.value = true
  saveErr.value = ''
  saveOk.value = ''
  try {
    const updated = await $fetch<{ slug: string, name: string }>(
      `/api/o/${orgSlug.value}`,
      {
        method: 'PATCH',
        body: { name: formName.value.trim(), slug: newSlug.value }
      }
    )
    saveOk.value = 'Saved.'
    if (updated.slug !== orgSlug.value) {
      // Hard cutover — old path stops working immediately.
      await navigateTo(`/@${updated.slug}/settings`)
    }
  } catch (err: unknown) {
    saveErr.value = (err as { data?: { statusMessage?: string } })?.data?.statusMessage || 'Failed to save'
  } finally {
    saving.value = false
  }
}

useHead({ title: 'General' })
</script>

<template>
  <div class="max-w-4xl mx-auto">
    <div class="space-y-4">
      <h1 class="text-3xl font-bold">
        General
      </h1>

      <div
        v-if="pending && !org"
        class="text-sm text-(--ui-text-muted)"
      >
        Loading...
      </div>

      <form
        v-else-if="org"
        class="space-y-4 max-w-md"
        @submit.prevent="submit"
      >
        <UFormField label="Name">
          <UInput
            v-model="formName"
            size="lg"
            :disabled="saving"
          />
        </UFormField>
        <UFormField
          label="Slug"
          help="Hard cutover — old paths break immediately when you change this."
        >
          <UInput
            v-model="formSlug"
            size="lg"
            :disabled="saving"
          />
        </UFormField>
        <UAlert
          v-if="saveErr"
          color="error"
          :title="saveErr"
        />
        <UAlert
          v-if="saveOk"
          color="success"
          :title="saveOk"
        />
        <UButton
          type="submit"
          :loading="saving"
          :disabled="!formName.trim() || !formSlug.trim()"
        >
          Save
        </UButton>
      </form>
    </div>

    <UModal
      v-model:open="slugModalOpen"
      title="Change this organization's slug?"
      :dismissible="!saving"
      :close="!saving"
      :ui="{ content: 'max-w-md' }"
    >
      <template #body>
        <form
          id="confirm-org-slug-form"
          class="space-y-5"
          @submit.prevent="confirmSlug"
        >
          <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt class="text-(--ui-text-muted)">
              Old address
            </dt>
            <dd class="font-mono break-all">
              /@{{ org?.slug }}
            </dd>
            <dt class="text-(--ui-text-muted)">
              New address
            </dt>
            <dd class="font-mono break-all">
              /@{{ newSlug }}
            </dd>
          </dl>
          <p class="text-sm">
            Links and bookmarks to the old address stop working right away, for
            everyone in the organization. They don't redirect to the new one.
          </p>
          <UFormField :label="`Type ${newSlug} to confirm`">
            <UInput
              v-model="slugConfirm"
              class="w-full"
              autofocus
              autocomplete="off"
              autocapitalize="none"
              spellcheck="false"
              :disabled="saving"
            />
          </UFormField>
        </form>
      </template>
      <template #footer>
        <div class="flex gap-2 justify-end w-full">
          <UButton
            variant="ghost"
            color="neutral"
            :disabled="saving"
            @click="slugModalOpen = false"
          >
            Cancel
          </UButton>
          <UButton
            type="submit"
            form="confirm-org-slug-form"
            color="error"
            :loading="saving"
            :disabled="!slugConfirmed"
          >
            Change slug
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
