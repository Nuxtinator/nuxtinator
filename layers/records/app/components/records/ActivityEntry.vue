<script setup lang="ts">
// One activity row on one muted line: a dot, the actor name and a sentence
// carrying the new value (the old one on hover), the write-time note when
// present, and a relative timestamp. Field settings resolve labels and
// kind-aware value formatting; unknown fields (deleted/orphan) fall back to
// the raw key and a JSON rendering of the snapshot.
import type { RecordsActivityItem } from '../../composables/useRecordsTimeline'
import type { RecordsFieldSetting } from '../../utils/field-kinds'

const props = defineProps<{
  activity: RecordsActivityItem
  /** Merged field settings of the record's type. */
  fields: RecordsFieldSetting[]
}>()

const { userName, ensureUserIds } = useRecordsUsers()

const fieldDef = computed(() =>
  props.activity.fieldKey
    ? props.fields.find(f => f.key === props.activity.fieldKey) ?? null
    : null
)

// A people field's snapshots name anyone, contacts included: resolve them by id.
watchEffect(() => {
  if (fieldDef.value?.kind !== 'user_select') return
  const ids = [props.activity.oldValue, props.activity.newValue]
    .flatMap(v => Array.isArray(v) ? v : [v])
    .filter((v): v is string => typeof v === 'string' && v !== '')
  if (ids.length > 0) ensureUserIds(ids).catch(() => {})
})

const fieldLabel = computed(() => fieldDef.value?.label ?? props.activity.fieldKey ?? '')

function formatSnapshot(value: unknown): string {
  if (value === null || value === undefined) return '—'
  const def = fieldDef.value
  if (def) return formatRecordsValue(value, def, { userName })
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean') {
    return String(value)
  }
  return JSON.stringify(value)
}

// Channel activity snapshots carry { channel_id, channel_type, value }.
function channelValue(snapshot: unknown): string {
  const value = (snapshot as { value?: unknown } | null)?.value
  return typeof value === 'string' ? value : ''
}

const sentence = computed(() => {
  const a = props.activity
  switch (a.action) {
    case 'created':
      return 'created this record'
    case 'field_changed':
      return `changed ${fieldLabel.value}`
    case 'channel_linked': {
      const value = channelValue(a.newValue)
      return value ? `added ${value}` : `added a ${fieldLabel.value} entry`
    }
    case 'channel_unlinked': {
      const value = channelValue(a.oldValue)
      return value ? `removed ${value}` : `removed a ${fieldLabel.value} entry`
    }
    case 'consent_changed':
      return 'updated consent'
    case 'shared':
      return 'shared this record'
    case 'unshared':
      return 'removed a share'
    case 'deleted':
      return 'deleted this record'
    case 'repeated':
      return 'finished this, and the next one was made'
    case 'repeat_created':
      return 'made this as the next repeat'
    case 'duplicated':
      return 'made this as a copy'
    default:
      // Freeform system actions read as words; their detail lives in `note`.
      return a.action.replaceAll('_', ' ')
  }
})

// The new value goes in the sentence.
const summary = computed(() => {
  const a = props.activity
  if (a.action !== 'field_changed') return a.note ? `${sentence.value}: ${a.note}` : sentence.value
  const def = fieldDef.value
  if (def?.kind === 'rich_text' || def?.kind === 'textarea') return `edited ${fieldLabel.value}`
  const empty = a.newValue === null || a.newValue === undefined || a.newValue === '' || (Array.isArray(a.newValue) && a.newValue.length === 0)
  if (empty) return `cleared ${fieldLabel.value}`
  const value = formatSnapshot(a.newValue)
  return def?.column === 'status' ? `moved this to ${value}` : `set ${fieldLabel.value} to ${value}`
})

// The value before the change, shown on hover; long text has none worth a tooltip.
const previous = computed(() => {
  const a = props.activity
  if (a.action !== 'field_changed') return undefined
  const kind = fieldDef.value?.kind
  if (kind === 'rich_text' || kind === 'textarea') return undefined
  return `Before: ${formatSnapshot(a.oldValue)}`
})
</script>

<template>
  <div class="flex items-center gap-3 py-1.5 text-[13px] text-(--ui-text-muted)">
    <span class="relative z-10 ms-2.5 size-3 shrink-0 rounded-full border-2 border-(--ui-border-accented) bg-(--ui-bg)" />
    <p
      class="min-w-0 break-words"
      :title="previous"
    >
      <span class="font-medium text-(--ui-text-toned)">{{ activity.actorName }}</span>
      {{ summary }}
      <span
        v-if="activity.viaClient"
        class="whitespace-nowrap"
      > · via {{ activity.viaClient }}</span>
      <span class="whitespace-nowrap"> · <RelativeTime :value="activity.createdAt" /></span>
    </p>
  </div>
</template>
