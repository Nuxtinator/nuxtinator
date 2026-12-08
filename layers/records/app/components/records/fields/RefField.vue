<script setup lang="ts">
// A ref: one target owned by another layer (a meeting), picked through the
// field's ref source. The chosen target shows as a chip, linking to it when
// the source gives it a page;
// a target the caller can't see, or one that's gone, shows as such. The
// pencil beside the chip opens the search to change it.
import type { RecordsRefValue } from '#records'
import type { RecordsFieldSetting } from '../../../utils/field-kinds'

const props = defineProps<{
  field: RecordsFieldSetting
  modelValue: unknown
  readonly?: boolean
}>()

const emit = defineEmits<{
  commit: [value: string | null]
}>()

// Labels seen so far, so a just-committed id renders before the server's
// hydrated value replaces it.
const knownLabels = ref(new Map<string, string>())

const current = computed<RecordsRefValue | null>(() => {
  const raw = props.modelValue
  if (raw !== null && typeof raw === 'object' && 'id' in raw) return raw as RecordsRefValue
  if (typeof raw === 'string' && raw !== '') return { id: raw, label: knownLabels.value.get(raw) ?? '' }
  return null
})

watch(current, (value) => {
  if (value?.label) knownLabels.value.set(value.id, value.label)
}, { immediate: true })

const chipLabel = computed(() => {
  const value = current.value
  if (!value) return ''
  if (value.hidden) return 'Hidden'
  if (value.missing) return 'Deleted'
  return value.label || '…'
})

const searchTerm = ref('')
const results = ref<Array<{ id: string, label: string }>>([])
const loading = ref(false)

async function search(q: string): Promise<void> {
  const source = props.field.source
  if (!source || props.readonly) return
  loading.value = true
  try {
    const res = await $fetch<{ items: Array<{ id: string, label: string }> }>(`/api/records/refs/${source}`, {
      query: { q: q.trim() || undefined, limit: 20 }
    })
    results.value = res.items
    for (const item of res.items) knownLabels.value.set(item.id, item.label)
  } catch {
    // Keep the previous results on a failed search.
  } finally {
    loading.value = false
  }
}

// Targets load when the picker first opens, so reading a record costs no search.
let loaded = false
function onOpen(open: boolean) {
  if (!open || loaded) return
  loaded = true
  search(searchTerm.value)
}

let timer: ReturnType<typeof setTimeout> | null = null
watch(searchTerm, (q) => {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    search(q)
  }, 250)
})
onBeforeUnmount(() => {
  if (timer) clearTimeout(timer)
})

const items = computed(() => {
  const out = results.value.map(r => ({ label: r.label, value: r.id }))
  const value = current.value
  if (value && !out.some(i => i.value === value.id)) out.push({ label: chipLabel.value, value: value.id })
  return out
})

function onChange(value: unknown) {
  const next = typeof value === 'string' && value !== '' ? value : null
  if (next === (current.value?.id ?? null)) return
  emit('commit', next)
}
</script>

<template>
  <div class="flex flex-wrap items-center gap-1.5 min-h-8">
    <span
      v-if="current"
      class="inline-flex items-center min-w-0 rounded-md bg-(--ui-bg-elevated) ring ring-inset ring-(--ui-border-accented)"
    >
      <UButton
        v-if="current.url"
        :to="current.url"
        color="neutral"
        variant="link"
        size="xs"
        :icon="current.hidden ? 'i-lucide-lock' : current.missing ? 'i-lucide-circle-off' : (field.icon || 'i-lucide-link')"
        class="min-w-0"
        :class="{ 'pe-1': !readonly && !field.required }"
      >
        <span class="truncate">{{ chipLabel }}</span>
      </UButton>
      <span
        v-else
        class="inline-flex items-center gap-1 min-w-0 px-2 py-1 text-xs text-(--ui-text-muted)"
        :class="{ 'pe-1': !readonly && !field.required }"
      >
        <UIcon
          :name="current.hidden ? 'i-lucide-lock' : current.missing ? 'i-lucide-circle-off' : (field.icon || 'i-lucide-link')"
          class="size-4 shrink-0"
        />
        <span class="truncate">{{ chipLabel }}</span>
      </span>
      <button
        v-if="!readonly && !field.required"
        type="button"
        :aria-label="`Clear ${field.label}`"
        class="me-1.5 rounded-sm text-(--ui-text-dimmed) hover:text-(--ui-text)"
        @click="emit('commit', null)"
      >
        <UIcon
          name="i-lucide-x"
          class="size-3.5 block"
        />
      </button>
    </span>
    <USelectMenu
      v-if="!readonly"
      v-model:search-term="searchTerm"
      :model-value="current?.id"
      :items="items"
      ignore-filter
      :loading="loading"
      value-key="value"
      label-key="label"
      variant="ghost"
      size="sm"
      trailing-icon=""
      :content="{ align: 'start' }"
      :aria-label="current ? `Change ${field.label}` : field.label"
      :class="{ '-ms-2.5': !current }"
      :ui="{ base: current ? 'p-1.5' : undefined, content: 'w-64' }"
      @update:model-value="onChange"
      @update:open="onOpen"
    >
      <UIcon
        :name="current ? 'i-lucide-pencil' : 'i-lucide-plus'"
        class="size-4 text-(--ui-text-dimmed)"
      />
      <span
        v-if="!current"
        class="text-(--ui-text-dimmed)"
      >Add {{ field.label.toLowerCase() }}</span>
    </USelectMenu>
    <span
      v-if="!current && readonly"
      class="text-sm"
    >—</span>
  </div>
</template>
