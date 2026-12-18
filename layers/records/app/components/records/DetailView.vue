<script setup lang="ts">
// Record detail in two columns: the main part holds the header (back link,
// click-to-rename name, status badge, share popover, delete button), the
// record's long text (its description), the records under it (a task's
// subtasks, as a list to tick off and add to), the records that mention this
// one, and the merged comment/activity timeline; a sidebar holds every other
// field, in the sections' declared order: a row for each one with a value and
// an add button for each empty one (RecordsFieldGroup). On a narrow screen the sidebar sits
// between those first two and the rest. `embedded` is for a dialog: a close button stands
// in for the back link, and deleting reports back instead of leaving the
// page. The
// server-evaluated capabilities on the detail response gate every write
// affordance: without canEdit, editors render as formatted read-only values,
// field widgets lose their mutation controls and renaming is off; anyone
// who can open the record can comment. The delete button needs canDelete. With canEdit,
// editable kinds commit inline through the optimistic patchFields. Kinds with
// a registered field widget (the crm layer's channel widget) render through
// it instead; widgets change the record through their own routes and ask for
// a refetch. Any action that writes activity rows refreshes the timeline so it
// stays in step without a full reload. Setting a closed status asks for the
// reason first (RecordsCloseRecordModal).
import { getRecordsDetailPanels, getRecordsFieldWidget, getRecordsTypeRoute, RECORDS_REMINDER_KEY, RECORDS_REPEAT_KEY } from '#records'
import type { RecordsConnectedRecord } from '#records'
import type { RecordsTypeFields } from '../../composables/useRecordsTypes'
import type { RecordsFieldSetting } from '../../utils/field-kinds'

const props = defineProps<{
  typeKey: string
  recordId: string
  /** Shown inside a dialog rather than as a page. */
  embedded?: boolean
  /** Where the back link goes, in place of the referrer or the type's list. */
  backTo?: string
  backLabel?: string
  /** On a narrow screen, the timeline comes before the fields sidebar. */
  timelineFirst?: boolean
  /** No status badge under the name, for a page that shows the status elsewhere. */
  hideStatusBadge?: boolean
}>()

const emit = defineEmits<{
  /** A write to the record landed. */
  changed: []
  deleted: []
  close: []
}>()

defineSlots<{
  /** Extra header buttons, before Share. */
  actions?: () => unknown
  /** Extra sections at the end of the sidebar. */
  sidebar?: () => unknown
}>()

const typeKey = computed(() => props.typeKey)
const recordId = computed(() => props.recordId)
const orgKey = useRecordsOrgKey()

const { types, ensureTypes, getFields } = useRecordsTypes()
const typePath = useRecordsTypePath()
const toast = useToast()

const typeInfo = computed(() => types.value.find(t => t.key === typeKey.value) ?? null)

// Keyed on the org as well as the type: switching orgs keeps this page
// instance alive (same route record, new orgSlug param), and the caches are
// per-org, so the fetches must re-run.
const fieldSettings = ref<RecordsTypeFields | null>(null)
const fieldsError = ref<string | null>(null)
watch([typeKey, orgKey], async ([key, org]) => {
  ensureTypes().catch(() => {
    // The fields fetch below reports errors; the back label falls back.
  })
  fieldSettings.value = null
  fieldsError.value = null
  if (!key) return
  const current = () => key === typeKey.value && org === orgKey.value
  try {
    const res = await getFields(key)
    if (current()) fieldSettings.value = res
  } catch (err) {
    if (current()) fieldsError.value = recordsErrorMessage(err, 'Failed to load record type')
  }
}, { immediate: true })

const { record, pending, error, refresh, patchFields } = useRecordsRecord(typeKey, recordId)
const shareConfirm = useRecordsShareConfirm()

// Who made the record, for the footer; records the system made have no creator.
const { byId: usersById, ensureUserIds } = useRecordsUsers()
const creator = computed(() => {
  const id = record.value?.createdBy
  const user = id ? usersById.value.get(id) : undefined
  return id && user ? { id, name: user.name, avatarUrl: user.avatarUrl } : null
})
watch(() => record.value?.createdBy, (id) => {
  if (id) ensureUserIds([id])
}, { immediate: true })

if (!props.embedded) useHead({ title: () => record.value?.name || undefined })

// The back link goes wherever the user came from (a meeting the task was
// opened from, a contact's timeline, ...) — the router stashes the SPA
// referrer in history.state.back. A record opened directly (fresh tab or
// deep link) has none, so it goes up to its parent record, else to the list
// an app registers for its type (contacts). The records app's own type lists
// are admin-only, so other records get no back link. SSR is off, so history
// is always readable.
const referrer = computed(() => window.history.state?.back as string | null)
const parentLink = computed(() => {
  for (const f of fieldSettings.value?.fields ?? []) {
    if (f.hierarchy !== 'parent' || !f.target) continue
    const raw = record.value?.fields[f.key]
    const parent = Array.isArray(raw) ? raw[0] as RecordsConnectedRecord | string | undefined : undefined
    if (parent && typeof parent === 'object' && !parent.hidden) return { to: typePath(f.target, parent.id), label: parent.name }
  }
  return null
})
const typeListPath = computed(() => getRecordsTypeRoute(typeKey.value) ? typePath(typeKey.value) : null)
const backTo = computed(() => props.backTo ?? referrer.value ?? parentLink.value?.to ?? typeListPath.value)
const backLabel = computed(() => props.backLabel ?? (referrer.value ? 'Back' : parentLink.value?.label ?? typeInfo.value?.label ?? 'Back'))

// Server-evaluated capability flags for this record (see RecordCapabilities).
const canEdit = computed(() => record.value?.capabilities.canEdit ?? false)
const { user } = useAuth()
const currentUserId = computed(() => (user.value as { id?: string } | null)?.id ?? null)
const canShare = computed(() => record.value?.capabilities.canShare ?? false)
const canDelete = computed(() => record.value?.capabilities.canDelete ?? false)

// A record linked to a user account shows that account's name and email
// addresses; only the person changes them (see server/utils/account-link.ts).
const accountLinked = computed(() => !!record.value?.userId)

// The timeline self-fetches; this handle re-pulls it after actions on this
// page that append activity rows.
const timeline = ref<{ refresh: () => Promise<void> } | null>(null)
function refreshTimeline() {
  timeline.value?.refresh()
}

// For a page that changes the record through its own routes (a feedback
// item's message moving it to Pending): reload the record and its timeline.
defineExpose({
  refresh: async () => {
    await refresh()
    refreshTimeline()
  }
})

const statusField = computed(() =>
  fieldSettings.value?.fields.find(f => f.column === 'status') ?? null
)

// Closing: a status option flagged `closed` archives the record. When the
// type has a reason field, closing asks for the reason first, and the reason
// row only shows while the record is closed.
const reasonField = computed(() => {
  const key = fieldSettings.value?.closedReasonField
  return key ? fieldSettings.value?.fields.find(f => f.key === key) ?? null : null
})
function isClosedStatus(value: unknown): boolean {
  return typeof value === 'string' && !!statusField.value?.options?.[value]?.closed
}
const recordClosed = computed(() => isClosedStatus(record.value?.status))

interface SectionGroup {
  key: string
  label: string
  fields: RecordsFieldSetting[]
}

// The name field renders in the header, not as a row.
const visibleFields = computed(() =>
  (fieldSettings.value?.fields ?? []).filter(f =>
    !f.hidden && !f.orphan && f.column !== 'name'
    && (f.key !== reasonField.value?.key || recordClosed.value)))

// Long text gets the main column's width; every other field is a sidebar row.
const isLongText = (f: RecordsFieldSetting) => (f.kind === 'textarea' || f.kind === 'rich_text') && !getRecordsFieldWidget(f.kind)
// A long text marked emptyAsButton is an add button while empty, until opened.
const openedLongText = ref(new Set<string>())
watch(recordId, () => {
  openedLongText.value = new Set()
})
const longTextFields = computed(() => visibleFields.value.filter(f => isLongText(f)
  && (!f.emptyAsButton || openedLongText.value.has(f.key) || !recordsFieldIsEmpty(fieldValue(f)))))
const longTextButtons = computed(() => canEdit.value
  ? visibleFields.value.filter(f => isLongText(f) && f.emptyAsButton && !longTextFields.value.includes(f))
  : [])
function openLongText(key: string) {
  openedLongText.value = new Set([...openedLongText.value, key])
}

// The records under this one (of its own type or another) are a list in the
// main column instead of a sidebar row. Each child points at its parent
// through the field paired with the children field, hidden or not.
const childrenField = computed(() =>
  visibleFields.value.find(f => f.hierarchy === 'children' && !!f.target && !!f.reverseKey) ?? null)
const parentKey = computed(() => childrenField.value?.reverseKey ?? null)

// Images in rich text are the record's text images, or files on one of its
// attachments fields.
const imageFiles = computed(() => [
  ...record.value?.images ?? [],
  ...(fieldSettings.value?.fields ?? [])
    .filter(f => f.kind === 'attachments')
    .flatMap(f => recordsAttachmentList(record.value?.fields[f.key]))
])
const imageUploadUrl = computed(() => canEdit.value
  ? `/api/records/entries/${typeKey.value}/${recordId.value}/images`
  : undefined)

// Sidebar sections in their declared order, each with its visible fields
// (the endpoint returns fields sorted by order). Fields without a section —
// or referencing an unknown key — collect in a trailing group.
const sectionGroups = computed<SectionGroup[]>(() => {
  const def = fieldSettings.value
  if (!def) return []
  const visible = visibleFields.value.filter(f => !isLongText(f) && f.key !== childrenField.value?.key)
  const known = new Set(Object.keys(def.sections))
  const groups = Object.entries(def.sections)
    .sort((a, b) => (a[1].order ?? 0) - (b[1].order ?? 0))
    .map(([key, section]) => ({
      key,
      label: section.label,
      fields: visible.filter(f => f.section === key)
    }))
  const rest = visible.filter(f => !f.section || !known.has(f.section))
  if (rest.length > 0) groups.push({ key: '_other', label: 'Other', fields: rest })
  return groups.filter(g => g.fields.length > 0)
})

// Detail panels other layers inject above the timeline (e.g. inbox's
// conversations panel). Each self-gates on its own permission and renders
// nothing when unauthorized, so the page just lists whatever matches the type.
const detailPanels = computed(() => getRecordsDetailPanels(typeKey.value).filter(p => p.placement !== 'top'))
const topPanels = computed(() => getRecordsDetailPanels(typeKey.value).filter(p => p.placement === 'top'))

function fieldValue(field: RecordsFieldSetting): unknown {
  return record.value?.fields[field.key] ?? null
}

// Repeat and reminder count from the due date, so they wait for one.
function fieldEditable(field: RecordsFieldSetting): boolean {
  if (field.readOnly) return false
  if (field.key !== RECORDS_REPEAT_KEY && field.key !== RECORDS_REMINDER_KEY) return true
  const due = fieldSettings.value?.fields.find(f => f.due)
  return !!due && fieldValue(due) !== null && fieldValue(due) !== ''
}

// Field widgets change the record through their own routes; the record
// refetch picks up the new values and the timeline the new activity rows.
function onWidgetChanged() {
  refresh()
  refreshTimeline()
  emit('changed')
}

function onTimelineChanged() {
  refresh()
  emit('changed')
}

// Adds or removes only the caller, which needs no edit access on a self-service field.
const selfSaving = ref<string | null>(null)
async function toggleSelf(field: RecordsFieldSetting, on: boolean) {
  const me = currentUserId.value
  if (!me || selfSaving.value) return
  selfSaving.value = field.key
  const current = Array.isArray(fieldValue(field)) ? (fieldValue(field) as unknown[]).map(String) : []
  const next = on ? [...current.filter(id => id !== me), me] : current.filter(id => id !== me)
  try {
    await patchFields(
      { [field.key]: { values: [on ? { value: me } : { value: me, delete: true }] } },
      { optimistic: { [field.key]: next } }
    )
    refreshTimeline()
    emit('changed')
  } catch (err) {
    toast.add({
      title: 'Update failed',
      description: recordsErrorMessage(err, `Failed to update ${field.label}`),
      color: 'error'
    })
  } finally {
    selfSaving.value = null
  }
}

const closing = ref<{ status: string } | null>(null)
const closingOpen = ref(false)
const closingSaving = ref(false)

async function commitField(field: RecordsFieldSetting, value: unknown) {
  if (field.column === 'status' && reasonField.value && isClosedStatus(value) && !recordClosed.value) {
    closing.value = { status: value as string }
    closingOpen.value = true
    return
  }
  try {
    const saved = await shareConfirm(confirmShare => patchFields({ [field.key]: value }, { confirmShare }))
    if (saved) {
      refreshTimeline()
      emit('changed')
    }
  } catch (err) {
    toast.add({
      title: 'Update failed',
      description: recordsErrorMessage(err, `Failed to update ${field.label}`),
      color: 'error'
    })
  }
}

async function closeRecord(reason: string) {
  if (!closing.value || !statusField.value || !reasonField.value) return
  closingSaving.value = true
  try {
    await patchFields({ [statusField.value.key]: closing.value.status, [reasonField.value.key]: reason })
    closingOpen.value = false
    refresh()
    refreshTimeline()
    emit('changed')
  } catch (err) {
    toast.add({
      title: 'Close failed',
      description: recordsErrorMessage(err, 'Failed to close record'),
      color: 'error'
    })
  } finally {
    closingSaving.value = false
  }
}

async function rename(name: string) {
  try {
    await patchFields({ name })
    refreshTimeline()
    emit('changed')
  } catch (err) {
    toast.add({
      title: 'Rename failed',
      description: recordsErrorMessage(err, 'Failed to rename record'),
      color: 'error'
    })
  }
}

// Hard delete, then to where the page's back link points, else home. Pages
// refetch on mount, so the removed record is gone from the one landed on
// without cache surgery. Inside a dialog the caller closes it instead.
const deleting = ref(false)
async function removeRecord() {
  deleting.value = true
  try {
    // Widened to string: the typed-route template for this path unions in
    // GET-only siblings and rejects DELETE.
    const url: string = `/api/records/entries/${typeKey.value}/${recordId.value}`
    await $fetch(url, { method: 'DELETE' })
    emit('deleted')
    if (!props.embedded) await navigateTo(backTo.value ?? '/')
  } catch (err) {
    toast.add({
      title: 'Delete failed',
      description: recordsErrorMessage(err, 'Failed to delete record'),
      color: 'error'
    })
  } finally {
    deleting.value = false
  }
}
</script>

<template>
  <div class="max-w-6xl mx-auto space-y-6">
    <UAlert
      v-if="error || fieldsError"
      color="error"
      :title="error || fieldsError || 'Something went wrong'"
    />

    <template v-else-if="record">
      <RecordsHeader
        :record="record"
        :status-field="hideStatusBadge ? null : statusField"
        :back-to="embedded ? null : backTo"
        :back-label="backLabel"
        :back-in-history="!props.backTo && !!referrer"
        :closable="embedded"
        :can-edit="canEdit && !accountLinked"
        :can-share="canShare"
        :can-delete="canDelete"
        :deleting="deleting"
        @rename="rename"
        @share-changed="refreshTimeline"
        @delete="removeRecord"
        @close="emit('close')"
      >
        <template #actions>
          <slot name="actions" />
        </template>
      </RecordsHeader>

      <p
        v-if="accountLinked"
        class="flex items-center gap-1.5 text-sm text-(--ui-text-muted)"
      >
        <UIcon
          name="i-lucide-user-round-check"
          class="size-4 shrink-0"
        />
        This person has an account. Their name and email address come from it, and only they can change them.
      </p>

      <div class="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1fr)_24rem] lg:items-start">
        <!-- One column on large screens; on narrow ones its two parts become
             grid items so the sidebar can sit between them. -->
        <div class="contents lg:block lg:min-w-0 lg:space-y-6">
          <div
            v-if="longTextFields.length > 0 || longTextButtons.length > 0 || childrenField || topPanels.length > 0"
            class="order-1 min-w-0 space-y-6"
          >
            <component
              :is="panel.component"
              v-for="panel in topPanels"
              :key="panel.id"
              :record-id="record.id"
              :record-type="typeKey"
            />
            <RecordsFieldRow
              v-for="field in longTextFields"
              :key="field.key"
              layout="stacked"
              :field="field"
              :value="fieldValue(field)"
              :editable="canEdit"
              :images="imageFiles"
              :image-upload-url="imageUploadUrl"
              @commit="(value: unknown) => commitField(field, value)"
              @uploaded="onWidgetChanged"
            />
            <div
              v-if="longTextButtons.length > 0"
              class="flex flex-wrap gap-1.5"
            >
              <UButton
                v-for="field in longTextButtons"
                :key="field.key"
                color="neutral"
                variant="outline"
                size="xs"
                icon="i-lucide-plus"
                :aria-label="`Add ${field.label}`"
                @click="openLongText(field.key)"
              >
                <UIcon
                  :name="recordsFieldIcon(field)"
                  class="size-3.5 shrink-0"
                />
                {{ field.label }}
              </UButton>
            </div>
            <RecordsChildrenList
              v-if="childrenField && parentKey"
              :type-key="typeKey"
              :record-id="recordId"
              :field="childrenField"
              :parent-key="parentKey"
              :status-field="statusField"
              :needs-reason="!!reasonField"
              :can-add="canEdit"
              @changed="onWidgetChanged"
            />
          </div>

          <div class="order-3 min-w-0 space-y-6">
            <RecordsMentionedIn
              :type-key="typeKey"
              :record-id="recordId"
            />

            <component
              :is="panel.component"
              v-for="panel in detailPanels"
              :key="panel.id"
              :record-id="record.id"
              :record-type="typeKey"
            />

            <RecordsTimeline
              ref="timeline"
              :type-key="typeKey"
              :record-id="recordId"
              :can-comment="true"
              @changed="onTimelineChanged"
            />

            <p
              class="flex-wrap items-center gap-x-1 text-xs text-(--ui-text-muted)"
              :class="timelineFirst ? 'hidden lg:flex' : 'flex'"
            >
              <span>Created</span>
              <template v-if="creator">
                <span>by</span>
                <UAvatar
                  v-bind="recordsPersonAvatarProps(creator.id, creator)"
                  size="3xs"
                />
                <span>{{ creator.name }}</span>
              </template>
              <RelativeTime :value="record.createdAt" />
              <span>· Updated</span>
              <RelativeTime :value="record.updatedAt" />
            </p>
          </div>
        </div>

        <aside
          class="min-w-0 space-y-6"
          :class="timelineFirst ? 'order-4 lg:order-none' : 'order-2'"
        >
          <RecordsFieldGroup
            v-for="group in sectionGroups"
            :key="`${recordId}:${group.key}`"
            :label="group.label"
            :fields="group.fields"
            :values="record.fields"
            :editable="canEdit"
            :addable="fieldEditable"
            @commit="commitField"
          >
            <template #default="{ field }">
              <div
                v-if="getRecordsFieldWidget(field.kind)"
                class="grid grid-cols-1 gap-1.5 px-4 py-3"
              >
                <div class="text-sm text-(--ui-text-muted)">
                  <UIcon
                    :name="recordsFieldIcon(field)"
                    class="size-4 shrink-0 inline-block align-text-bottom mr-1"
                  />{{ field.label }}<span
                    v-if="field.required"
                    class="text-(--ui-error)"
                  > *</span>
                </div>
                <div class="min-w-0">
                  <component
                    :is="getRecordsFieldWidget(field.kind)!.component"
                    :record="record"
                    :type-key="typeKey"
                    :field="field"
                    :value="fieldValue(field)"
                    :editable="canEdit"
                    @refresh="onWidgetChanged"
                  />
                </div>
              </div>
              <RecordsFieldRow
                v-else
                :layout="isLongText(field) ? 'stacked' : 'compact'"
                :class="isLongText(field) ? 'px-4 py-3' : ''"
                :field="field"
                :value="fieldValue(field)"
                :editable="canEdit && fieldEditable(field)"
                :images="isLongText(field) ? imageFiles : undefined"
                :image-upload-url="isLongText(field) ? imageUploadUrl : undefined"
                :upload-url="field.kind === 'attachments' ? `/api/records/entries/${typeKey}/${recordId}/attachments?field=${field.key}` : undefined"
                :suggest-url="field.kind === 'tags' ? `/api/records/entries/${typeKey}/tags?field=${field.key}` : undefined"
                :self-user-id="field.selfService ? currentUserId : undefined"
                :self-pending="selfSaving === field.key"
                @commit="commitField(field, $event)"
                @self="toggleSelf(field, $event)"
                @uploaded="onWidgetChanged"
              />
            </template>
          </RecordsFieldGroup>

          <slot name="sidebar" />
        </aside>
      </div>

      <RecordsCloseRecordModal
        v-if="reasonField"
        v-model:open="closingOpen"
        :record-name="record.name"
        :reason-field="reasonField"
        :saving="closingSaving"
        @confirm="closeRecord"
      />
    </template>

    <div
      v-else-if="pending"
      class="grid place-items-center py-24 text-(--ui-text-muted)"
    >
      <UIcon
        name="i-lucide-loader-circle"
        class="size-6 animate-spin"
      />
    </div>
  </div>
</template>
