<script setup lang="ts">
// Search + filter bar for the list page. `q`, `status` and `where` bind to
// the URL-backed list state; the search input debounces before writing so
// typing doesn't fire a request per keystroke. The status select appears
// only when the type has a status field. Every other field is filtered
// through the filter builder behind the "Filter · N" button, whose tree
// (rules and groups, all or any) is `where`.
import { recordsFilterRuleCount } from '#records'
import type { RecordsFilterGroup } from '#records/client'
import type { RecordsFieldSetting } from '../../utils/field-kinds'

const props = defineProps<{
  statusField: RecordsFieldSetting | null
  fields: RecordsFieldSetting[]
  /** The type's plural label, for the builder's title. */
  typeLabel?: string
  /** The type's key, for tags fields' suggestions. */
  typeKey?: string
}>()

const q = defineModel<string>('q', { default: '' })
const status = defineModel<string | null>('status', { default: null })
const where = defineModel<RecordsFilterGroup | null>('where', { default: null })

const search = ref(q.value)
watch(q, (v) => {
  if (v !== search.value) search.value = v
})

let timer: ReturnType<typeof setTimeout> | null = null
watch(search, (v) => {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    q.value = v
  }, 250)
})
onBeforeUnmount(() => {
  if (timer) clearTimeout(timer)
})

interface StatusItem {
  label: string
  value: string | null
}

const statusItems = computed<StatusItem[]>(() => {
  const options = props.statusField?.options
  if (!options) return []
  return [
    { label: 'All statuses', value: null },
    ...Object.entries(options)
      .filter(([, opt]) => !opt.deleted)
      .map(([key, opt]) => ({ label: opt.label, value: key as string | null }))
  ]
})

const filterOpen = ref(false)
const filterCount = computed(() => recordsFilterRuleCount(where.value))

function tagSuggestUrl(fieldKey: string): string | null {
  return props.typeKey ? `/api/records/entries/${props.typeKey}/tags?field=${encodeURIComponent(fieldKey)}` : null
}

function onFilterSave(filter: RecordsFilterGroup | null) {
  where.value = filter
  filterOpen.value = false
}
</script>

<template>
  <div class="flex flex-col sm:flex-row gap-2">
    <UInput
      v-model="search"
      icon="i-lucide-search"
      placeholder="Search..."
      class="flex-1"
    />
    <USelectMenu
      v-if="statusField"
      v-model="status"
      :items="statusItems"
      value-key="value"
      label-key="label"
      placeholder="Status"
      class="sm:w-48"
    />
    <UButton
      icon="i-lucide-list-filter"
      :variant="filterCount > 0 ? 'soft' : 'outline'"
      :color="filterCount > 0 ? 'primary' : 'neutral'"
      :disabled="fields.length === 0"
      @click="filterOpen = true"
    >
      Filter{{ filterCount > 0 ? ` · ${filterCount}` : '' }}
    </UButton>

    <RecordsFilterModal
      v-model:open="filterOpen"
      :title="typeLabel ? `Filter ${typeLabel.toLowerCase()}` : 'Filter'"
      :fields="fields"
      :filter="where"
      :tag-suggest-url="tagSuggestUrl"
      @save="onFilterSave"
    />
  </div>
</template>
