<script setup lang="ts">
// The avatars on one row of a record's children list (a deliverable's tasks).
// Clicking them opens the people field's own editor in a popover with its
// search already open, and each change saves at once. The editor starts from
// the record's value of that one field, since the row's avatars span every
// people field it has.
import type { RecordDetail } from '../../composables/useRecordsRecord'
import type { RecordsFieldSetting } from '../../utils/field-kinds'

const props = defineProps<{
  typeKey: string
  recordId: string
  recordName: string
  /** The people field the popover sets. */
  field: RecordsFieldSetting
  /** Everyone the row's list summary names. */
  assignedTo: string[]
}>()

const emit = defineEmits<{
  changed: []
}>()

const toast = useToast()
const shareConfirm = useRecordsShareConfirm()
const { byId } = useRecordsUsers()

const open = ref(false)
const value = ref<string[] | null>(null)
const url = computed(() => `/api/records/entries/${props.typeKey}/${props.recordId}`)

function toIds(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map(String)
  return typeof raw === 'string' && raw !== '' ? [raw] : []
}

watch(open, async (isOpen) => {
  value.value = null
  if (!isOpen) return
  try {
    const res = await $fetch<RecordDetail>(url.value)
    if (open.value) value.value = toIds(res.fields[props.field.key])
  } catch (err) {
    open.value = false
    toast.add({ title: recordsErrorMessage(err, 'Failed to load the record'), color: 'error' })
  }
})

async function commit(next: unknown) {
  const ids = toIds(next)
  const previous = value.value
  value.value = ids
  try {
    const saved = await shareConfirm(confirmShare => $fetch(url.value, {
      method: 'PATCH',
      body: { fields: { [props.field.key]: ids }, ...(confirmShare ? { confirmShare: true } : {}) }
    }))
    if (saved === undefined) {
      value.value = previous
      return
    }
    emit('changed')
  } catch (err) {
    value.value = previous
    toast.add({ title: recordsErrorMessage(err, `Failed to update ${props.field.label}`), color: 'error' })
  }
}

// Opens the editor's search once the value has loaded.
const body = ref<HTMLElement | null>(null)
watch(body, async (el) => {
  if (!el) return
  await nextTick()
  el.querySelector<HTMLElement>('[aria-haspopup]:not([disabled])')?.click()
})

const names = computed(() => props.assignedTo.map(id => byId.value.get(id)?.name ?? 'Unknown user').join(', '))
</script>

<template>
  <UPopover
    v-model:open="open"
    :content="{ align: 'end' }"
  >
    <button
      type="button"
      class="flex items-center gap-1 shrink-0 rounded-full p-0.5 -m-0.5 hover:bg-(--ui-bg-elevated) focus-visible:outline-2 focus-visible:outline-(--ui-primary)"
      :class="assignedTo.length > 0 ? '' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:none)]:opacity-100'"
      :aria-label="assignedTo.length > 0 ? `${field.label} of ${recordName}: ${names}` : `Add ${field.label.toLowerCase()} to ${recordName}`"
    >
      <template v-if="assignedTo.length > 0">
        <UAvatar
          v-for="id in assignedTo.slice(0, 3)"
          :key="id"
          v-bind="userAvatarProps({ id, name: byId.get(id)?.name, image: byId.get(id)?.avatarUrl })"
          :title="byId.get(id)?.name ?? 'Unknown user'"
          size="2xs"
        />
      </template>
      <span
        v-else
        class="flex items-center justify-center size-5 rounded-full border border-dotted border-(--ui-border-accented) text-(--ui-text-dimmed)"
        :title="`Add ${field.label.toLowerCase()}`"
      >
        <UIcon
          name="i-lucide-plus"
          class="size-3"
        />
      </span>
    </button>
    <template #content>
      <div class="w-72 p-1">
        <div
          v-if="value === null"
          class="flex items-center justify-center p-4"
        >
          <UIcon
            name="i-lucide-loader-circle"
            class="size-4 animate-spin text-(--ui-text-dimmed)"
          />
        </div>
        <div
          v-else
          ref="body"
        >
          <RecordsFieldRow
            layout="stacked"
            class="p-2"
            :field="field"
            :value="value"
            editable
            @commit="commit"
          />
        </div>
      </div>
    </template>
  </UPopover>
</template>
