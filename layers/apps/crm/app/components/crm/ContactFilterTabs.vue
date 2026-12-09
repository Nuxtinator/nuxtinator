<script setup lang="ts">
// The tabs under the contacts list's search bar: All, the person's saved
// filters in the order made, and an "Unsaved filter" tab while the list shows
// a filter from a link. The selected saved tab has a menu (edit, rename,
// delete). A tab whose filter names a field or operator the contacts no
// longer offer is marked, with a way to fix or delete it.
import { isRecordsFilterGroup, recordsFilterOpsFor } from '#records'
import type { RecordsFieldSetting, RecordsFilterNode } from '#records/client'
import type { CrmContactFilter } from '../../utils/contact-filters'
import { CRM_CONTACT_FILTER_NAME_MAX } from '../../utils/contact-filters'

const props = defineProps<{
  filters: CrmContactFilter[]
  /** The selected saved filter's id; null on All or the unsaved tab. */
  activeId: string | null
  /** The list shows a filter from a link that isn't saved. */
  unsaved: boolean
  fields: RecordsFieldSetting[]
}>()

const emit = defineEmits<{
  select: [id: string | null]
  edit: []
  rename: [id: string, name: string]
  delete: [id: string]
  discardUnsaved: []
}>()

const confirmAction = useConfirm()

const filterFields = computed(() => recordsFilterFields(props.fields))

function nodeBroken(node: RecordsFilterNode): boolean {
  if (isRecordsFilterGroup(node)) return node.rules.length === 0 || node.rules.some(nodeBroken)
  const field = filterFields.value.find(f => f.key === node.field)
  return !field || !recordsFilterOpsFor(field).includes(node.op)
}

const broken = computed(() => {
  const out = new Set<string>()
  if (filterFields.value.length === 0) return out
  for (const f of props.filters) {
    if (f.where.rules.some(nodeBroken)) out.add(f.id)
  }
  return out
})

const activeBroken = computed(() => props.activeId !== null && broken.value.has(props.activeId))

function tabMenu(f: CrmContactFilter) {
  return [
    [
      { label: 'Edit filter', icon: 'i-lucide-list-filter', onSelect: () => emit('edit') },
      { label: 'Rename', icon: 'i-lucide-pencil', onSelect: () => openRename(f) }
    ],
    [{ label: 'Delete', icon: 'i-lucide-trash-2', color: 'error' as const, onSelect: () => confirmDelete(f) }]
  ]
}

async function confirmDelete(f: CrmContactFilter) {
  if (!await confirmAction({ title: `Delete "${f.name}"?`, confirmLabel: 'Delete' })) return
  emit('delete', f.id)
}

const alertActions = computed(() => [
  { label: 'Fix filter', color: 'warning' as const, variant: 'solid' as const, onClick: () => emit('edit') },
  {
    label: 'Delete tab',
    color: 'neutral' as const,
    variant: 'ghost' as const,
    onClick: () => {
      const f = props.filters.find(x => x.id === props.activeId)
      if (f) confirmDelete(f)
    }
  }
])

const renameOpen = ref(false)
const renameId = ref<string | null>(null)
const renameValue = ref('')

function openRename(f: CrmContactFilter) {
  renameId.value = f.id
  renameValue.value = f.name
  renameOpen.value = true
}

function submitRename() {
  const name = renameValue.value.trim()
  if (!name || !renameId.value) return
  emit('rename', renameId.value, name)
  renameOpen.value = false
}
</script>

<template>
  <div class="space-y-2">
    <nav
      class="flex items-center gap-1 min-w-0 overflow-x-auto"
      aria-label="Saved filters"
    >
      <div
        class="flex items-center shrink-0 rounded-md"
        :class="activeId === null && !unsaved ? 'bg-(--ui-bg-elevated)' : ''"
      >
        <UButton
          variant="ghost"
          :color="activeId === null && !unsaved ? 'primary' : 'neutral'"
          size="sm"
          :aria-current="activeId === null && !unsaved ? 'page' : undefined"
          @click="emit('select', null)"
        >
          All
        </UButton>
      </div>

      <div
        v-for="f in filters"
        :key="f.id"
        class="flex items-center shrink-0 rounded-md"
        :class="f.id === activeId ? 'bg-(--ui-bg-elevated)' : ''"
      >
        <UButton
          :icon="broken.has(f.id) ? 'i-lucide-triangle-alert' : undefined"
          variant="ghost"
          :color="broken.has(f.id) ? 'warning' : f.id === activeId ? 'primary' : 'neutral'"
          size="sm"
          :aria-current="f.id === activeId ? 'page' : undefined"
          :title="broken.has(f.id) ? 'This filter needs fixing' : undefined"
          @click="emit('select', f.id)"
        >
          {{ f.name }}
        </UButton>
        <UDropdownMenu
          v-if="f.id === activeId"
          :items="tabMenu(f)"
        >
          <UButton
            icon="i-lucide-chevron-down"
            variant="ghost"
            color="neutral"
            size="xs"
            :aria-label="`${f.name} tab options`"
          />
        </UDropdownMenu>
      </div>

      <div
        v-if="unsaved"
        class="flex items-center shrink-0 rounded-md bg-(--ui-bg-elevated)"
      >
        <UButton
          icon="i-lucide-list-filter"
          variant="ghost"
          color="primary"
          size="sm"
          class="italic"
          aria-current="page"
          @click="emit('edit')"
        >
          Unsaved filter
        </UButton>
        <UButton
          variant="ghost"
          color="neutral"
          size="xs"
          @click="emit('edit')"
        >
          Save as tab
        </UButton>
        <UButton
          icon="i-lucide-x"
          variant="ghost"
          color="neutral"
          size="xs"
          aria-label="Discard unsaved filter"
          @click="emit('discardUnsaved')"
        />
      </div>
    </nav>

    <UAlert
      v-if="activeBroken"
      color="warning"
      variant="subtle"
      icon="i-lucide-triangle-alert"
      title="This tab's filter uses a field that contacts no longer have."
      :actions="alertActions"
    />

    <UModal
      v-model:open="renameOpen"
      title="Rename tab"
    >
      <template #body>
        <form
          id="crm-rename-filter"
          @submit.prevent="submitRename"
        >
          <UFormField label="Name">
            <UInput
              v-model="renameValue"
              :maxlength="CRM_CONTACT_FILTER_NAME_MAX"
              class="w-full"
              autofocus
            />
          </UFormField>
        </form>
      </template>
      <template #footer>
        <div class="flex w-full justify-end gap-2">
          <UButton
            variant="ghost"
            @click="renameOpen = false"
          >
            Cancel
          </UButton>
          <UButton
            type="submit"
            form="crm-rename-filter"
            :disabled="!renameValue.trim()"
          >
            Save
          </UButton>
        </div>
      </template>
    </UModal>
  </div>
</template>
