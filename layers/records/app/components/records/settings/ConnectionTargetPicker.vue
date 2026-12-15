<script setup lang="ts">
// The schema builder's extra inputs for connection fields (registered in
// plugins/register-records-ui.ts): which record type the field links to,
// whether the link nests one type's records under the other's, and whether a
// plain link also shows on the linked type (`reverse`). Target and nesting
// are locked after the field is created; a one-way field the schema builder
// made (`pairable`) can still be made two-way.
import { RECORDS_FIELD_EDITOR_TYPE } from '../../../utils/field-kinds'

const model = defineModel<Record<string, unknown>>({ default: () => ({}) })

const props = defineProps<{
  readonly?: boolean
  disabled?: boolean
}>()
const readonly = computed(() => props.readonly)

const { types, ensureTypes } = useRecordsTypes()

onMounted(() => {
  // A load failure leaves the picker empty; submit stays disabled.
  ensureTypes().catch(() => {})
})

const items = computed(() =>
  types.value.filter(t => !t.orphan).map(t => ({ label: t.label, value: t.key })))

const target = computed({
  get: () => typeof model.value.target === 'string' ? model.value.target : undefined,
  set: (v: string | undefined) => { model.value = { ...model.value, target: v } }
})

const NESTING_ITEMS = [
  { value: 'none', label: 'No nesting', description: 'A plain link between records.' },
  { value: 'children', label: 'They sit under this', description: 'The linked records sit under this one, like a deliverable\'s tasks.' },
  { value: 'parent', label: 'This sits under them', description: 'This record sits under the one it links to.' }
]

// "No nesting" leaves the key out, so a plain connection sends nothing extra.
const nesting = computed({
  get: () => model.value.nesting === 'children' || model.value.nesting === 'parent' ? model.value.nesting : 'none',
  set: (v: string) => {
    const { nesting: _dropped, ...rest } = model.value
    model.value = v === 'none' ? rest : { ...rest, nesting: v }
  }
})
const nestingLabel = computed(() => NESTING_ITEMS.find(i => i.value === nesting.value)?.label)

const editedType = inject(RECORDS_FIELD_EDITOR_TYPE, null)
const typeLabel = (key: unknown) => types.value.find(t => t.key === key)?.label ?? (typeof key === 'string' ? key : '')
const targetLabel = computed(() => typeLabel(target.value))

// The stored half of a two-way link, shown on an existing field.
const pair = computed(() => model.value.pair === 'primary' || model.value.pair === 'mirror' ? model.value.pair : null)
const canAddReverse = computed(() => nesting.value === 'none' && !pair.value && (!readonly.value || model.value.pairable === true))

const reverse = computed(() => {
  const value = model.value.reverse as { label?: unknown } | undefined
  return value ? { label: typeof value.label === 'string' ? value.label : '' } : null
})
const twoWay = computed({
  get: () => !!reverse.value,
  set: (on: boolean) => {
    const { reverse: _dropped, ...rest } = model.value
    model.value = on ? { ...rest, reverse: { label: editedType ? typeLabel(editedType.value) : '' } } : rest
  }
})
const reverseLabel = computed({
  get: () => reverse.value?.label ?? '',
  set: (label: string) => { model.value = { ...model.value, reverse: { label } } }
})

// Nesting already shows on both types, so a two-way link is offered only without it.
watch(nesting, (v) => {
  if (v !== 'none' && reverse.value) twoWay.value = false
})
</script>

<template>
  <UFormField
    label="Links to"
    :required="!readonly"
    :help="readonly ? undefined : 'The record type this field points at. Locked after the field is created.'"
  >
    <USelectMenu
      v-if="!readonly"
      v-model="target"
      :items="items"
      value-key="value"
      label-key="label"
      placeholder="Pick a record type"
      class="w-full"
      :disabled="disabled"
    />
    <UBadge
      v-else
      variant="subtle"
      color="neutral"
    >
      {{ items.find(t => t.value === target)?.label ?? target }}
    </UBadge>
  </UFormField>

  <UFormField v-if="!readonly || nesting !== 'none'">
    <template #label>
      Nesting
      <InfoTip>
        <p>Nested records open as a board of their own, and whoever can see a record sees everything under it.</p>
        <p>The matching field is added to the other record type. Locked after the field is created.</p>
      </InfoTip>
    </template>
    <URadioGroup
      v-if="!readonly"
      v-model="nesting"
      :items="NESTING_ITEMS"
      variant="card"
      :disabled="disabled"
    />
    <UBadge
      v-else
      variant="subtle"
      color="neutral"
    >
      {{ nestingLabel }}
    </UBadge>
  </UFormField>

  <UFormField v-if="pair">
    <template #label>
      Two-way
      <InfoTip text="A link set on either type shows on both. No access comes with the link." />
    </template>
    <UBadge
      variant="subtle"
      color="neutral"
      icon="i-lucide-arrow-left-right"
    >
      {{ pair === 'primary' ? `Also shown on ${targetLabel}` : `Linked from ${targetLabel}` }}
    </UBadge>
  </UFormField>

  <template v-else-if="canAddReverse && target">
    <UFormField>
      <template #label>
        Show on {{ targetLabel }} too
        <InfoTip>
          <p>Adds a field to {{ targetLabel }} listing the records that link to it. A link set on either type shows on both.</p>
          <p>No access comes with the link: people still see only the records they could already open.</p>
          <p v-if="readonly">
            The links this field already holds show on both types.
          </p>
        </InfoTip>
      </template>
      <USwitch
        v-model="twoWay"
        :disabled="disabled"
      />
    </UFormField>
    <UFormField
      v-if="twoWay"
      :label="`Field label on ${targetLabel}`"
      required
    >
      <UInput
        v-model="reverseLabel"
        class="w-full"
        :disabled="disabled"
      />
    </UFormField>
  </template>
</template>
