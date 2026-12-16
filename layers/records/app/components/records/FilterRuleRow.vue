<script setup lang="ts">
// One rule of the filter builder: field, operator, and a value editor that
// fits the field's kind — options for selects, people (with "Me") for user
// fields, records for connections, a ref source's targets for refs, dates,
// numbers, or free text; tags suggest the tags in use as you type; a storage
// driver's operator gets one select per param. Changing the field or operator resets the value to that shape's
// empty value.
import {
  getRecordsFieldKind,
  isRecordsPersonRef,
  RECORDS_FILTER_ME,
  recordsFilterOpLabel,
  recordsFilterOpsFor,
  recordsFilterValueShape
} from '#records'
import type { RecordsFilterRule, RecordsFilterRuleOp } from '#records/client'
import type { RecordsFilterField } from '../../utils/filter-builder'
import type { RecordsUser } from '../../composables/useRecordsUsers'

const props = defineProps<{
  rule: RecordsFilterRule
  fields: RecordsFilterField[]
  readonly?: boolean
}>()

const emit = defineEmits<{
  'update:rule': [rule: RecordsFilterRule]
  'remove': []
}>()

const field = computed(() => props.fields.find(f => f.key === props.rule.field) ?? null)
const ops = computed(() => field.value ? recordsFilterOpsFor(field.value) : [])
const shape = computed(() => recordsFilterValueShape(props.rule.op))

const fieldItems = computed(() => props.fields.map(f => ({ label: f.label, value: f.key })))
const opItems = computed(() => ops.value.map(op => ({ label: recordsFilterOpLabel(op, field.value), value: op })))

function update(patch: Partial<RecordsFilterRule>) {
  emit('update:rule', { ...props.rule, ...patch })
}

function onField(key: string) {
  const next = props.fields.find(f => f.key === key)
  if (!next) return
  emit('update:rule', recordsEmptyRule(next, recordsFilterOpsFor(next)[0]!))
}

function onOp(op: RecordsFilterRuleOp) {
  if (!field.value) return
  // A number of days and a date are both one value, but not the same kind;
  // a driver's operators each take their own params.
  const nextShape = recordsFilterValueShape(op)
  const keep = nextShape === shape.value && nextShape !== 'choices' && (op === 'next_days') === (props.rule.op === 'next_days')
  emit('update:rule', keep ? { ...props.rule, op } : recordsEmptyRule(field.value, op))
}

// A driver's operator: one select per declared param.
const choiceParams = computed(() => field.value?.filterOps?.find(o => o.op === props.rule.op)?.params ?? [])
function choiceValue(key: string): string | undefined {
  const v = (props.rule.value as Record<string, unknown> | undefined)?.[key]
  return typeof v === 'string' && v !== '' ? v : undefined
}
function setChoice(key: string, v: string) {
  update({ value: { ...(props.rule.value as Record<string, string> | undefined), [key]: v } })
}

// --- value editors -------------------------------------------------------------

const { users, byId, ensureUsers, ensureUserIds, searchUsers } = useRecordsUsers()

const optionItems = computed(() => {
  const f = field.value
  if (!f) return []
  if (f.kind === 'user_select') {
    const contacts = [...contactResults.value]
    for (const id of chosenRefIds().filter(isRecordsPersonRef)) {
      if (!contacts.some(c => c.id === id)) contacts.push(byId.value.get(id) ?? { id, name: 'Contact', email: '', avatarUrl: null })
    }
    return [
      { label: 'Me', value: RECORDS_FILTER_ME },
      ...users.value.map(u => ({ label: u.name, value: u.id })),
      ...contacts.map(c => ({ label: c.name, value: c.id, avatar: recordsPersonAvatarProps(c.id, c) }))
    ]
  }
  if (f.kind === 'connection') return targetItems.value
  if (f.kind === 'ref') return refItems.value
  return Object.entries(f.options ?? {})
    .filter(([, o]) => !o.deleted)
    .map(([key, o]) => ({ label: o.label, value: key }))
})

const usesOptions = computed(() => {
  const kind = field.value?.kind
  return kind === 'key_select' || kind === 'multi_select' || kind === 'user_select' || kind === 'connection' || kind === 'ref'
})

// Ref rules search the source's targets as you type; chosen ones keep their
// label when a search doesn't include them.
type RefTarget = { id: string, label: string, hidden?: true, missing?: true }
const refSource = computed(() => field.value?.kind === 'ref' ? field.value.source ?? null : null)
const refSearchTerm = ref('')
const refResults = ref<Array<{ label: string, value: string }>>([])
const refLabels = ref(new Map<string, string>())
const chosenRefIds = (): string[] => Array.isArray(props.rule.value) ? props.rule.value.map(String) : typeof props.rule.value === 'string' && props.rule.value !== '' ? [props.rule.value] : []
const refItems = computed(() => {
  const items = [...refResults.value]
  for (const id of chosenRefIds()) {
    if (!items.some(i => i.value === id)) items.unshift({ label: refLabels.value.get(id) ?? '…', value: id })
  }
  return items
})

// A people field that can name contacts searches them as you type; chosen
// ones keep their names when a search moves on.
const peopleType = computed(() => field.value?.kind === 'user_select' ? field.value.peopleType ?? null : null)
const contactResults = ref<RecordsUser[]>([])
let peopleTimer: ReturnType<typeof setTimeout> | null = null
watch(refSearchTerm, (q) => {
  if (peopleTimer) clearTimeout(peopleTimer)
  if (!peopleType.value) return
  peopleTimer = setTimeout(async () => {
    try {
      contactResults.value = (await searchUsers(q, { people: true })).filter(u => u.kind === 'record')
    } catch {
      // Keep the previous results on a failed search.
    }
  }, 250)
})
watch(() => peopleType.value ? chosenRefIds().filter(isRecordsPersonRef) : [], (ids) => {
  if (ids.length > 0) ensureUserIds(ids).catch(() => {})
}, { immediate: true })
onBeforeUnmount(() => {
  if (peopleTimer) clearTimeout(peopleTimer)
})

async function searchRefs(source: string, q: string): Promise<void> {
  try {
    const res = await $fetch<{ items: RefTarget[] }>(`/api/records/refs/${source}`, { query: { q: q.trim() || undefined, limit: 50 } })
    if (refSource.value !== source) return
    refResults.value = res.items.map(r => ({ label: r.label, value: r.id }))
    for (const r of res.items) refLabels.value.set(r.id, r.label)
  } catch {
    // The picker keeps its previous results; the rule can still be removed.
  }
}

watch(refSource, async (source) => {
  refResults.value = []
  refSearchTerm.value = ''
  if (!source) return
  const chosen = chosenRefIds()
  const [, current] = await Promise.all([
    searchRefs(source, ''),
    chosen.length > 0
      ? $fetch<{ items: RefTarget[] }>(`/api/records/refs/${source}`, { query: { ids: chosen.join(',') } }).catch(() => ({ items: [] as RefTarget[] }))
      : Promise.resolve({ items: [] as RefTarget[] })
  ])
  for (const c of current.items) refLabels.value.set(c.id, c.hidden ? 'Hidden' : c.missing ? 'Deleted' : c.label)
}, { immediate: true })

let refTimer: ReturnType<typeof setTimeout> | null = null
watch(refSearchTerm, (q) => {
  if (refTimer) clearTimeout(refTimer)
  const source = refSource.value
  if (!source) return
  refTimer = setTimeout(() => {
    searchRefs(source, q)
  }, 250)
})
onBeforeUnmount(() => {
  if (refTimer) clearTimeout(refTimer)
})

// Connection rules pick records of the target type.
const targetItems = ref<Array<{ label: string, value: string }>>([])
watch(() => field.value?.kind === 'connection' ? field.value.target : null, async (target) => {
  targetItems.value = []
  if (!target) return
  try {
    const res = await $fetch<{ items: Array<{ id: string, name: string }> }>(`/api/records/entries/${target}`, {
      query: { limit: 100, sort: 'name', dir: 'asc' }
    })
    targetItems.value = res.items.map(r => ({ label: r.name, value: r.id }))
  } catch {
    // The picker stays empty; the rule can still be removed.
  }
}, { immediate: true })

watch(() => field.value?.kind, (kind) => {
  if (kind === 'user_select') {
    ensureUsers().catch(() => {
      // Only "Me" is offered until the directory loads.
    })
  }
}, { immediate: true })

const inputType = computed(() => {
  const kind = field.value?.kind
  if (props.rule.op === 'next_days') return 'number'
  if (kind === 'date' || kind === 'datetime') return 'date'
  if (kind === 'number') return 'number'
  const compare = kind ? getRecordsFieldKind(kind)?.compare?.as : undefined
  if (compare === 'date') return 'date'
  if (compare === 'number') return 'number'
  return 'text'
})

function coerce(raw: string): string | number {
  return inputType.value === 'number' && raw !== '' ? Number(raw) : raw
}

const single = computed<string>({
  get: () => props.rule.value === undefined || props.rule.value === null ? '' : String(props.rule.value),
  set: v => update({ value: coerce(v) })
})

const singleOption = computed<string | undefined>({
  get: () => typeof props.rule.value === 'string' && props.rule.value !== '' ? props.rule.value : undefined,
  set: v => update({ value: v ?? '' })
})

// Tags rules suggest the tags in use, most used first; a typed tag that
// names one in any case picks it, anything else is added as typed.
const tagSuggestUrl = computed(() => field.value?.kind === 'tags' ? field.value.suggestUrl ?? null : null)
const tagSearchTerm = ref('')
const tagSuggestions = ref<string[]>([])

async function loadTags(url: string, q: string): Promise<void> {
  try {
    const res = await $fetch<{ tags: string[] }>(url, { query: q ? { q } : {} })
    if (url === tagSuggestUrl.value && q === tagSearchTerm.value.trim()) tagSuggestions.value = res.tags
  } catch {
    // No suggestions on a failed fetch; typed tags still go in.
  }
}

watch(tagSuggestUrl, (url) => {
  tagSuggestions.value = []
  tagSearchTerm.value = ''
  if (url && !props.readonly) loadTags(url, '')
}, { immediate: true })

let tagTimer: ReturnType<typeof setTimeout> | null = null
watch(tagSearchTerm, (q) => {
  if (tagTimer) clearTimeout(tagTimer)
  const url = tagSuggestUrl.value
  if (!url) return
  tagTimer = setTimeout(() => loadTags(url, q.trim()), 200)
})
onBeforeUnmount(() => {
  if (tagTimer) clearTimeout(tagTimer)
})

const tagItems = computed<string[]>(() => {
  const typed = tagSearchTerm.value.trim().toLowerCase()
  const out = [...tagSuggestions.value]
  for (const tag of list.value) {
    if (!out.includes(tag) && tag.toLowerCase().includes(typed)) out.push(tag)
  }
  return out
})

const tagCreateItem = computed(() => {
  const typed = tagSearchTerm.value.trim().toLowerCase()
  if (typed === '' || tagItems.value.some(t => t.toLowerCase() === typed)) return false
  return { position: 'bottom' as const, when: 'always' as const }
})

function setTags(values: string[]) {
  const next: string[] = []
  for (const raw of values.map(t => t.trim())) {
    const tag = tagItems.value.find(t => t.toLowerCase() === raw.toLowerCase()) ?? raw
    if (tag !== '' && !next.includes(tag)) next.push(tag)
  }
  list.value = next
}

const list = computed<string[]>({
  get: () => Array.isArray(props.rule.value) ? props.rule.value.map(String) : [],
  set: v => update({ value: v })
})

const rangeFrom = computed<string>({
  get: () => Array.isArray(props.rule.value) ? String(props.rule.value[0] ?? '') : '',
  set: v => update({ value: [coerce(v), Array.isArray(props.rule.value) ? props.rule.value[1] ?? '' : ''] })
})
const rangeTo = computed<string>({
  get: () => Array.isArray(props.rule.value) ? String(props.rule.value[1] ?? '') : '',
  set: v => update({ value: [Array.isArray(props.rule.value) ? props.rule.value[0] ?? '' : '', coerce(v)] })
})

const BOOLEAN_ITEMS = [
  { label: 'Yes', value: true },
  { label: 'No', value: false }
]
const booleanValue = computed<boolean>({
  get: () => props.rule.value === true,
  set: v => update({ value: v })
})
</script>

<template>
  <div class="flex items-start gap-2 flex-wrap sm:flex-nowrap">
    <USelectMenu
      :model-value="rule.field"
      :items="fieldItems"
      value-key="value"
      label-key="label"
      size="sm"
      class="w-40 shrink-0"
      :disabled="readonly"
      @update:model-value="onField($event as string)"
    />
    <USelect
      :model-value="rule.op"
      :items="opItems"
      size="sm"
      class="w-36 shrink-0"
      :disabled="readonly"
      @update:model-value="onOp($event as RecordsFilterRuleOp)"
    />

    <div class="flex-1 min-w-40">
      <template v-if="shape === 'none'" />

      <div
        v-else-if="shape === 'choices'"
        class="flex items-center gap-2"
      >
        <USelect
          v-for="param in choiceParams"
          :key="param.key"
          :model-value="choiceValue(param.key)"
          :items="param.choices"
          :placeholder="param.label"
          :aria-label="param.label"
          size="sm"
          class="flex-1"
          :disabled="readonly"
          @update:model-value="setChoice(param.key, $event as string)"
        />
      </div>

      <USelect
        v-else-if="field?.kind === 'boolean'"
        v-model="booleanValue"
        :items="BOOLEAN_ITEMS"
        size="sm"
        class="w-full"
        :disabled="readonly"
      />

      <UInputMenu
        v-else-if="tagSuggestUrl && shape === 'list'"
        v-model:search-term="tagSearchTerm"
        :model-value="list"
        :items="tagItems"
        multiple
        ignore-filter
        open-on-focus
        :create-item="tagCreateItem"
        size="sm"
        placeholder="Type a tag…"
        class="w-full"
        :disabled="readonly"
        @update:model-value="setTags($event as string[])"
        @create="(tag: string) => setTags([...list, tag])"
      />

      <USelectMenu
        v-else-if="usesOptions && shape === 'list'"
        v-model="list"
        :items="optionItems"
        v-model:search-term="refSearchTerm"
        :ignore-filter="!!refSource"
        value-key="value"
        label-key="label"
        multiple
        size="sm"
        placeholder="Choose…"
        class="w-full"
        :disabled="readonly"
      />

      <USelectMenu
        v-else-if="usesOptions"
        v-model="singleOption"
        :items="optionItems"
        v-model:search-term="refSearchTerm"
        :ignore-filter="!!refSource"
        value-key="value"
        label-key="label"
        size="sm"
        placeholder="Choose…"
        class="w-full"
        :disabled="readonly"
      />

      <UInputTags
        v-else-if="shape === 'list'"
        v-model="list"
        size="sm"
        placeholder="Type and press Enter"
        class="w-full"
        :disabled="readonly"
      />

      <div
        v-else-if="shape === 'range'"
        class="flex items-center gap-2"
      >
        <UInput
          v-model="rangeFrom"
          :type="inputType"
          size="sm"
          class="flex-1"
          :disabled="readonly"
        />
        <span class="text-xs text-(--ui-text-muted)">and</span>
        <UInput
          v-model="rangeTo"
          :type="inputType"
          size="sm"
          class="flex-1"
          :disabled="readonly"
        />
      </div>

      <UInput
        v-else
        v-model="single"
        :type="inputType"
        size="sm"
        class="w-full"
        :disabled="readonly"
      />
    </div>

    <UButton
      v-if="!readonly"
      icon="i-lucide-x"
      variant="ghost"
      color="neutral"
      size="sm"
      aria-label="Remove rule"
      @click="emit('remove')"
    />
  </div>
</template>
