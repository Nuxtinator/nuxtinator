<script setup lang="ts">
// Field create/edit slideover. Create mode picks a kind from the admin
// whitelist (locked forever after create) and derives the key from the
// label until touched. Edit mode sends a minimal patch — only what actually
// changed — so untouched values never turn into stored overrides; the
// server additionally drops override values equal to the code defaults.
// The footer action deletes custom/stale fields outright, or resets a
// manifest field's overrides back to code defaults. Kinds with extra
// definition inputs (the channel kind's channel type) render the settings
// component a layer registered for them; kinds that need such inputs are
// offered only when that layer is loaded. Admin-creatable kinds other layers
// register follow the built-in ones when the server can store them too, and
// their extra inputs travel as `settings`.
import { getRecordsFieldKinds, getRecordsFieldKindSettings, isRecordsLayerFieldKind, recordsKindCanSearch, recordsKindSearchedByDefault } from '#records'
import type { RecordsFieldOption } from '#records'
import { RECORDS_FIELD_EDITOR_TYPE, type RecordsFieldSetting, type RecordsTypeSections } from '../../../utils/field-kinds'
import type { RecordsUpdateFieldPatch } from '../../../composables/useRecordsSchemaAdmin'

const props = defineProps<{
  typeKey: string
  sections: RecordsTypeSections
  /** Custom types take free-form section names; code types only declared ones. */
  typeIsCustom: boolean
  /** The field being edited; null = create mode. */
  field?: RecordsFieldSetting | null
}>()

const open = defineModel<boolean>('open', { default: false })

const emit = defineEmits<{
  saved: []
}>()

const isEdit = computed(() => !!props.field)

provide(RECORDS_FIELD_EDITOR_TYPE, toRef(props, 'typeKey'))

const admin = useRecordsSchemaAdmin()
const { types, getFields } = useRecordsTypes()

const label = ref('')
const fieldKey = ref('')
const kind = ref('text')
const icon = ref<string | null>(null)
const section = ref('')
const required = ref(false)
const searchable = ref(false)
const peopleRecords = ref(false)
const selfService = ref(false)
// The contacts' type while the crm offers it; people fields may then name contacts.
const peopleType = ref<string | null>(null)
const kindExtras = ref<Record<string, unknown>>({})
const optionsDraft = ref<Record<string, RecordsFieldOption>>({})
const keyTouched = ref(false)
const saving = ref(false)
const error = ref<string | null>(null)
const confirmingDelete = ref(false)

// Registered kinds the server can store; loaded when the editor opens to create.
const serverKinds = ref<string[]>([])

watch(open, async (v) => {
  if (!v) return
  getFields(props.typeKey)
    .then((res) => { peopleType.value = res.peopleType ?? null })
    .catch(() => { peopleType.value = null })
  if (!props.field) {
    $fetch<{ kinds: string[] }>('/api/records/schema/field-kinds')
      .then((res) => { serverKinds.value = res.kinds })
      .catch(() => { serverKinds.value = [] })
  }
  error.value = null
  saving.value = false
  confirmingDelete.value = false
  keyTouched.value = false
  if (props.field) {
    label.value = props.field.label
    fieldKey.value = props.field.key
    kind.value = props.field.kind
    icon.value = props.field.icon
    section.value = props.field.section ?? ''
    required.value = props.field.required
    searchable.value = props.field.searchable ?? false
    peopleRecords.value = props.field.peopleRecords ?? false
    selfService.value = props.field.selfService ?? false
    kindExtras.value = {
      ...(props.field.settings ?? {}),
      ...(props.field.channelType ? { channelType: props.field.channelType } : {}),
      ...(props.field.target ? { target: props.field.target } : {}),
      ...(props.field.hierarchy ? { nesting: props.field.hierarchy } : {}),
      ...(props.field.pair ? { pair: props.field.pair } : {}),
      // A one-way connection the schema builder made can still be made two-way.
      ...(props.field.kind === 'connection' && props.field.custom && !props.field.hierarchy && !props.field.pair ? { pairable: true } : {})
    }
    optionsDraft.value = JSON.parse(JSON.stringify(props.field.options ?? {}))
  } else {
    label.value = ''
    fieldKey.value = ''
    kind.value = 'text'
    icon.value = null
    section.value = ''
    required.value = false
    searchable.value = recordsKindSearchedByDefault('text')
    peopleRecords.value = false
    selfService.value = false
    kindExtras.value = {}
    optionsDraft.value = {}
  }
})

watch(kind, (v) => {
  if (isEdit.value) return
  kindExtras.value = {}
  searchable.value = recordsKindSearchedByDefault(v)
})

watch(label, (v) => {
  if (!isEdit.value && !keyTouched.value) fieldKey.value = recordsSlugify(v)
})

const isOptionKind = computed(() => RECORDS_OPTION_KINDS.has(kind.value))
// The name is always searched, so only other fields of a searchable kind get the switch.
const canSearch = computed(() => recordsKindCanSearch(kind.value) && !props.field?.column && !props.field?.orphan)
const kindSettings = computed(() => getRecordsFieldKindSettings(kind.value))
const canNamePeople = computed(() => kind.value === 'user_select' && !!peopleType.value && !props.field?.peopleRecordsLocked)
// Custom people fields always hold several people.
const canSelfService = computed(() => kind.value === 'user_select' && (!props.field || props.field.multiple))
const peopleLabel = computed(() => (types.value.find(t => t.key === peopleType.value)?.label ?? 'contacts').toLowerCase())
const keyValid = computed(() => RECORDS_SLUG_CLIENT_RE.test(fieldKey.value))

// Kinds needing a settings component appear only when one is registered.
const KINDS_NEEDING_SETTINGS = new Set(['communication_channel', 'connection'])
const kindOptions = computed(() => [
  ...RECORDS_ADMIN_KIND_OPTIONS
    .filter(k => !KINDS_NEEDING_SETTINGS.has(k.value) || !!getRecordsFieldKindSettings(k.value)),
  ...getRecordsFieldKinds()
    .filter(k => k.adminCreatable && serverKinds.value.includes(k.key))
    .map(k => ({ value: k.key, label: k.label }))
].map(k => ({ ...k, icon: recordsRendererFor(k.value).icon })))
// The chosen kind's icon, shown in the picker and the locked badge.
const kindIcon = computed(() => recordsRendererFor(kind.value).icon)

// The intrinsic name field of a custom type is synthesized in code (see the
// server's RECORDS_INTRINSIC_NAME_FIELD): not custom, not orphan, and — unlike a
// manifest field, whose override row a reset restores to visible defaults —
// nothing an admin should delete or reset away.
const isIntrinsicName = computed(() =>
  props.typeIsCustom
  && props.field?.key === 'name'
  && !props.field.custom
  && !props.field.orphan
)

// A manifest field's section can only be reassigned among declared sections
// (null would mean "revert to code default", not "no section"), so the
// "No section" choice is reserved for custom/stale fields.
//
// reka-ui reserves '' as its clear-selection sentinel and throws on any item
// whose value is an empty string, so "no section" travels through the select
// as NO_SECTION and maps back to the internal '' at the model boundary.
const NO_SECTION = '__none__'
const sectionModel = computed({
  get: () => section.value === '' ? NO_SECTION : section.value,
  set: (v: string) => { section.value = v === NO_SECTION ? '' : v }
})
const sectionItems = computed(() => {
  const declared = Object.entries(props.sections)
    .sort((a, b) => (a[1].order ?? 0) - (b[1].order ?? 0) || a[0].localeCompare(b[0]))
    .map(([key, s]) => ({ label: s.label, value: key }))
  if (props.field && !props.field.custom && !props.field.orphan) return declared
  return [{ label: 'No section', value: NO_SECTION }, ...declared]
})

// An existing one-way connection being made two-way: the label for the field on the other type.
const addedReverse = computed(() => {
  const value = isEdit.value ? kindExtras.value.reverse as { label?: string } | undefined : undefined
  return value ? { label: (value.label ?? '').trim() } : null
})

const canSubmit = computed(() =>
  label.value.trim().length > 0
  && (isEdit.value || keyValid.value)
  && (isEdit.value || kindSettings.value?.isComplete?.(kindExtras.value) !== false)
  && (!addedReverse.value || addedReverse.value.label !== '')
)

async function submit() {
  if (!canSubmit.value || saving.value) return
  saving.value = true
  error.value = null
  try {
    if (!props.field) {
      await admin.createField(props.typeKey, {
        fieldKey: fieldKey.value,
        kind: kind.value,
        label: label.value.trim(),
        icon: icon.value ?? undefined,
        section: section.value === '' ? undefined : section.value,
        required: required.value && kind.value !== 'attachments',
        ...(canSearch.value ? { searchable: searchable.value } : {}),
        ...(canNamePeople.value && peopleRecords.value ? { peopleRecords: true } : {}),
        ...(canSelfService.value && selfService.value ? { selfService: true } : {}),
        options: isOptionKind.value && Object.keys(optionsDraft.value).length > 0
          ? optionsDraft.value
          : undefined,
        ...(kindSettings.value
          ? (isRecordsLayerFieldKind(kind.value)
              ? (Object.keys(kindExtras.value).length > 0 ? { settings: kindExtras.value } : {})
              : kindExtras.value)
          : {})
      })
    } else {
      const patch: RecordsUpdateFieldPatch = {}
      if (label.value.trim() !== props.field.label) patch.label = label.value.trim()
      if (icon.value !== props.field.icon) patch.icon = icon.value
      if (required.value !== props.field.required) patch.required = required.value
      if (canSearch.value && searchable.value !== (props.field.searchable ?? false)) patch.searchable = searchable.value
      if (canNamePeople.value && peopleRecords.value !== (props.field.peopleRecords ?? false)) patch.peopleRecords = peopleRecords.value
      if (canSelfService.value && selfService.value !== (props.field.selfService ?? false)) patch.selfService = selfService.value
      const currentSection = props.field.section ?? ''
      if (section.value !== currentSection) {
        patch.section = section.value === '' ? null : section.value
      }
      if (
        isOptionKind.value
        && JSON.stringify(optionsDraft.value) !== JSON.stringify(props.field.options ?? {})
      ) {
        patch.options = optionsDraft.value
        patch.optionOrder = Object.keys(optionsDraft.value)
      }
      if (addedReverse.value) patch.reverse = addedReverse.value
      if (Object.keys(patch).length > 0) {
        await admin.updateField(props.typeKey, props.field.key, patch)
      }
    }
    open.value = false
    emit('saved')
  } catch (err) {
    error.value = recordsErrorMessage(err, 'Failed to save field')
  } finally {
    saving.value = false
  }
}

// Deletes a custom/stale field's row, or clears a manifest field's override
// row (the server rejects the latter when there is nothing to clear).
async function removeField() {
  if (!props.field || saving.value) return
  if (!confirmingDelete.value) {
    confirmingDelete.value = true
    return
  }
  saving.value = true
  error.value = null
  try {
    await admin.deleteField(props.typeKey, props.field.key)
    open.value = false
    emit('saved')
  } catch (err) {
    error.value = recordsErrorMessage(err, 'Failed to delete field')
    confirmingDelete.value = false
  } finally {
    saving.value = false
  }
}

const deleteLabel = computed(() => {
  if (!props.field) return ''
  if (props.field.custom || props.field.orphan) {
    return confirmingDelete.value ? 'Really delete?' : 'Delete field'
  }
  return confirmingDelete.value ? 'Really reset?' : 'Reset to defaults'
})
</script>

<template>
  <USlideover
    v-model:open="open"
    :ui="{ content: 'max-w-md' }"
  >
    <template #content>
      <form
        class="flex flex-col h-full"
        @submit.prevent="submit"
      >
        <header class="flex items-center justify-between gap-2 px-4 py-3 border-b border-(--ui-border)">
          <h2 class="text-lg font-semibold truncate">
            {{ isEdit ? `Edit ${field?.label}` : 'Add field' }}
          </h2>
          <UButton
            icon="i-lucide-x"
            variant="ghost"
            color="neutral"
            aria-label="Close"
            @click="open = false"
          />
        </header>

        <div class="flex-1 overflow-y-auto p-4 space-y-4">
          <UFormField
            label="Label"
            required
          >
            <UInput
              v-model="label"
              class="w-full"
              autofocus
              :disabled="saving"
            />
          </UFormField>

          <UFormField
            v-if="!isEdit"
            label="Key"
            required
            help="Lowercase letters, digits and underscores. Cannot be changed later."
            :error="fieldKey !== '' && !keyValid ? 'Must match [a-z][a-z0-9_]{1,40}' : undefined"
          >
            <UInput
              v-model="fieldKey"
              class="w-full font-mono"
              :disabled="saving"
              @input="keyTouched = true"
            />
          </UFormField>

          <UFormField
            :help="isEdit ? undefined : 'Locked after the field is created.'"
          >
            <template #label>
              Kind
              <InfoTip
                v-if="kind === 'user_select'"
                text="The people named here can see the record and everything under it, and are told when they're added."
              />
            </template>
            <USelectMenu
              v-if="!isEdit"
              v-model="kind"
              :items="kindOptions"
              :icon="kindIcon"
              value-key="value"
              label-key="label"
              :search-input="false"
              class="w-full"
              :disabled="saving"
            />
            <UBadge
              v-else
              variant="subtle"
              color="neutral"
              :icon="kindIcon"
            >
              {{ recordsKindLabel(kind) }}
            </UBadge>
          </UFormField>

          <component
            :is="kindSettings.component"
            v-if="kindSettings"
            v-model="kindExtras"
            :readonly="isEdit"
            :disabled="saving"
          />

          <UFormField
            label="Icon"
            help="Shown next to the field label. Leave empty for none."
          >
            <IconPicker
              v-model="icon"
              :disabled="saving"
            />
          </UFormField>

          <UFormField
            v-if="typeIsCustom"
            label="Section"
            help="Free-form group name; fields sharing a section render together."
          >
            <UInput
              v-model="section"
              class="w-full"
              :disabled="saving"
            />
          </UFormField>
          <UFormField
            v-else-if="sectionItems.length > 0"
            label="Section"
          >
            <USelectMenu
              v-model="sectionModel"
              :items="sectionItems"
              value-key="value"
              label-key="label"
              :search-input="false"
              class="w-full"
              :disabled="saving"
            />
          </UFormField>

          <UFormField
            v-if="kind !== 'attachments'"
            label="Required"
          >
            <USwitch
              v-model="required"
              :disabled="saving"
            />
          </UFormField>

          <UFormField v-if="canNamePeople">
            <template #label>
              Also allow {{ peopleLabel }}
              <InfoTip text="People outside the team can be named here too. They aren't shared the record, told about it or reminded of it." />
            </template>
            <USwitch
              v-model="peopleRecords"
              :disabled="saving"
            />
          </UFormField>

          <UFormField v-if="canSelfService">
            <template #label>
              People add themselves
              <InfoTip text="Everyone who can see a record gets an Add me button here, even without edit access. It adds or removes only them. Being on this field doesn't let anyone see the record." />
            </template>
            <USwitch
              v-model="selfService"
              :disabled="saving"
            />
          </UFormField>

          <UFormField v-if="canSearch">
            <template #label>
              Searchable
              <InfoTip text="Searching a list, or asking an agent to find records, also looks in this field." />
            </template>
            <USwitch
              v-model="searchable"
              :disabled="saving"
            />
          </UFormField>

          <UFormField
            v-if="isOptionKind"
          >
            <template #label>
              Options
              <InfoTip
                v-if="field?.column === 'status'"
                text="Mark the statuses that mean a record is closed (archived). Closing a record then asks for a reason when the type has a reason field."
              />
            </template>
            <RecordsSettingsFieldOptionEditor
              v-model="optionsDraft"
              :disabled="saving"
              :closable="field?.column === 'status'"
            />
          </UFormField>

          <UAlert
            v-if="confirmingDelete && field?.custom && field.hierarchy"
            color="warning"
            icon="i-lucide-triangle-alert"
            title="This also deletes the matching field on the other record type, and the records nested through it become top-level."
          />
          <UAlert
            v-if="confirmingDelete && field?.custom && field.pair === 'primary'"
            color="warning"
            icon="i-lucide-triangle-alert"
            title="This also deletes the field showing these links on the other record type."
          />
          <UAlert
            v-if="confirmingDelete && field?.custom && field.pair === 'mirror'"
            color="info"
            icon="i-lucide-info"
            title="The links stay on the other record type's field, which then shows them only there."
          />
          <UAlert
            v-if="error"
            color="error"
            :title="error"
          />
        </div>

        <footer class="flex items-center gap-2 px-4 py-3 border-t border-(--ui-border)">
          <UButton
            v-if="isEdit && !isIntrinsicName"
            :color="confirmingDelete ? 'error' : 'neutral'"
            variant="ghost"
            :disabled="saving"
            @click="removeField"
          >
            {{ deleteLabel }}
          </UButton>
          <span class="flex-1" />
          <UButton
            variant="ghost"
            :disabled="saving"
            @click="open = false"
          >
            Cancel
          </UButton>
          <UButton
            type="submit"
            :loading="saving"
            :disabled="!canSubmit"
          >
            {{ isEdit ? 'Save' : 'Add field' }}
          </UButton>
        </footer>
      </form>
    </template>
  </USlideover>
</template>
