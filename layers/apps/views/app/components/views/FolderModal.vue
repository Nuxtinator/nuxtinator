<script setup lang="ts">
// Names a new folder (moving the view it was opened from into it) or renames
// one. Opened through useViewsFolderModal.
const { request, close } = useViewsFolderModal()
const { createFolder, renameFolder, moveToFolder } = useViewsShelf()

const name = ref('')
const saving = ref(false)

const open = computed({
  get: () => request.value !== null,
  set: (v: boolean) => { if (!v && !saving.value) close() }
})
const renaming = computed(() => request.value?.folder)

watch(request, (r) => {
  if (r) name.value = r.folder?.name ?? ''
})

async function submit() {
  const r = request.value
  const value = name.value.trim()
  if (!r || !value || saving.value) return
  saving.value = true
  try {
    if (r.folder) {
      if (value !== r.folder.name) await renameFolder(r.folder, value)
    } else {
      const id = await createFolder(value)
      if (!id) return
      if (r.view) await moveToFolder(r.view, id)
    }
    close()
  } finally {
    saving.value = false
  }
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="renaming ? 'Rename folder' : 'New folder'"
    :dismissible="!saving"
  >
    <template #body>
      <form
        id="views-folder-form"
        class="space-y-5"
        @submit.prevent="submit"
      >
        <UFormField
          label="Name"
          required
        >
          <template #label>
            Name <InfoTip text="Folders are the same for everyone in the org. Each person sees a folder only when it holds a view they can open." />
          </template>
          <UInput
            v-model="name"
            autofocus
            class="w-full"
            maxlength="80"
            placeholder="Tech inventory"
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
          @click="close()"
        >
          Cancel
        </UButton>
        <UButton
          type="submit"
          form="views-folder-form"
          :loading="saving"
          :disabled="!name.trim()"
        >
          {{ renaming ? 'Rename' : 'Create folder' }}
        </UButton>
      </div>
    </template>
  </UModal>
</template>
