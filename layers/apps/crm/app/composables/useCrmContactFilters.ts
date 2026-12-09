import type { RecordsFilterGroup } from '#records/client'
import {
  CRM_CONTACT_FILTERS_KEY,
  CRM_CONTACT_FILTERS_MAX,
  CRM_CONTACT_FILTERS_NAMESPACE,
  type CrmContactFilter
} from '../utils/contact-filters'

// crypto.randomUUID needs a secure context; an id only has to be unique in one person's list.
function newFilterId(): string {
  return Math.random().toString(36).slice(2, 10).padEnd(8, '0')
}

// The signed-in person's saved contact filters in the active org, and the
// edits the contacts list makes to them. Each edit saves the whole list and
// reports a failure with a toast; it returns false then.
export function useCrmContactFilters() {
  const setting = useUserSetting<CrmContactFilter[]>(CRM_CONTACT_FILTERS_NAMESPACE, CRM_CONTACT_FILTERS_KEY)
  const toast = useToast()
  const filters = computed(() => setting.value.value ?? [])

  async function write(next: CrmContactFilter[], failure: string): Promise<boolean> {
    try {
      await setting.save(next)
      return true
    } catch (err) {
      toast.add({ color: 'error', title: failure, description: (err as { statusMessage?: string })?.statusMessage })
      return false
    }
  }

  async function add(name: string, where: RecordsFilterGroup): Promise<CrmContactFilter | null> {
    if (filters.value.length >= CRM_CONTACT_FILTERS_MAX) {
      toast.add({ color: 'error', title: `You can keep up to ${CRM_CONTACT_FILTERS_MAX} saved filters` })
      return null
    }
    const entry: CrmContactFilter = { id: newFilterId(), name, where }
    return await write([...filters.value, entry], 'Failed to save the filter') ? entry : null
  }

  async function update(id: string, patch: Partial<Omit<CrmContactFilter, 'id'>>): Promise<boolean> {
    return await write(filters.value.map(f => f.id === id ? { ...f, ...patch } : f), 'Failed to save the filter')
  }

  async function remove(id: string): Promise<boolean> {
    return await write(filters.value.filter(f => f.id !== id), 'Failed to delete the filter')
  }

  return { filters, pending: setting.pending, error: setting.error, add, update, remove }
}
