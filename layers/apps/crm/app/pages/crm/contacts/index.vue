<script setup lang="ts">
// The contacts list, rendered by the records list view without its type
// switcher — the CRM app is contacts only. Under the search bar sit the
// person's saved filters as tabs (CrmContactFilterTabs): `?tab=<id>` selects
// one, whose filter the page hands the list. A `?where=` filter without a tab
// (a shared link) shows as an unsaved tab. The Filter button names what it
// saves: on All or the unsaved tab Save adds a tab; on a saved tab Save updates
// it and "Save as new tab" adds one.
import type { RecordsFilterGroup } from '#records/client'

definePageMeta({ middleware: 'auth' })

const { types } = useRecordsTypes()

useHead({ title: () => types.value.find(t => t.key === 'contacts')?.label ?? 'Contacts' })

const route = useRoute()
const router = useRouter()
const { filters, add, update, remove } = useCrmContactFilters()

function queryString(key: string): string {
  const raw = route.query[key]
  return typeof raw === 'string' ? raw : ''
}

const activeTab = computed(() => filters.value.find(f => f.id === queryString('tab')) ?? null)

const linkedWhere = computed<RecordsFilterGroup | null>(() => {
  const raw = queryString('where')
  if (!raw || queryString('tab')) return null
  try {
    const parsed: unknown = JSON.parse(raw)
    if (parsed && typeof parsed === 'object' && Array.isArray((parsed as { rules?: unknown }).rules)
      && (parsed as RecordsFilterGroup).rules.length > 0) {
      return parsed as RecordsFilterGroup
    }
  } catch {
    // A malformed link reads as no filter.
  }
  return null
})

const where = computed(() => activeTab.value?.where ?? linkedWhere.value)

const filterModal = computed(() => activeTab.value
  ? { named: true, name: activeTab.value.name, saveAsLabel: 'Save as new tab' }
  : { named: true, name: '' })

function selectTab(id: string | null) {
  router.replace({ query: { ...route.query, tab: id ?? undefined, where: undefined, page: undefined } })
}

async function onFilterSave(filter: RecordsFilterGroup | null, name: string) {
  if (!filter) return
  if (activeTab.value) {
    await update(activeTab.value.id, { name, where: filter })
    return
  }
  const created = await add(name, filter)
  if (created) selectTab(created.id)
}

async function onFilterSaveAs(filter: RecordsFilterGroup, name: string) {
  const created = await add(name, filter)
  if (created) selectTab(created.id)
}

async function onRename(id: string, name: string) {
  await update(id, { name })
}

async function onDelete(id: string) {
  if (await remove(id) && queryString('tab') === id) selectTab(null)
}
</script>

<template>
  <RecordsListView
    type-key="contacts"
    :switcher="false"
    :where="where"
    :filter-modal="filterModal"
    @filter-save="onFilterSave"
    @filter-save-as="onFilterSaveAs"
  >
    <template #below-filters="{ fields, openFilter }">
      <CrmContactFilterTabs
        :filters="filters"
        :active-id="activeTab?.id ?? null"
        :unsaved="!activeTab && linkedWhere !== null"
        :fields="fields"
        @select="selectTab"
        @edit="openFilter"
        @rename="onRename"
        @delete="onDelete"
        @discard-unsaved="selectTab(null)"
      />
    </template>
  </RecordsListView>
</template>
