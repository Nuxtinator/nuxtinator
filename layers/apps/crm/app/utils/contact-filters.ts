// A person's saved filters on the contacts list: the tabs after "All". Kept in
// core's per-user settings store, one list per person per org (user setting
// `crm:contact_filters`, registered in register-crm.ts).
import type { RecordsFilterGroup } from '#records/client'

export interface CrmContactFilter {
  id: string
  name: string
  where: RecordsFilterGroup
}

export const CRM_CONTACT_FILTERS_NAMESPACE = 'crm'
export const CRM_CONTACT_FILTERS_KEY = 'contact_filters'
export const CRM_CONTACT_FILTERS_MAX = 50
export const CRM_CONTACT_FILTER_NAME_MAX = 80

const ID_PATTERN = /^[\w-]{1,40}$/

// Keeps the well-formed entries, at most CRM_CONTACT_FILTERS_MAX, names cut to
// CRM_CONTACT_FILTER_NAME_MAX. A tree is only checked for its shape: the
// fields it names can change, and the list endpoint refuses a stale one.
export function parseCrmContactFilters(value: unknown): CrmContactFilter[] {
  if (!Array.isArray(value)) throw new Error('Saved filters must be a list')
  const out: CrmContactFilter[] = []
  const ids = new Set<string>()
  for (const entry of value) {
    if (out.length >= CRM_CONTACT_FILTERS_MAX) break
    if (!entry || typeof entry !== 'object') continue
    const { id, name, where } = entry as Record<string, unknown>
    if (typeof id !== 'string' || !ID_PATTERN.test(id) || ids.has(id)) continue
    if (typeof name !== 'string' || name.trim() === '') continue
    if (!where || typeof where !== 'object') continue
    const { match, rules } = where as Record<string, unknown>
    if ((match !== 'all' && match !== 'any') || !Array.isArray(rules) || rules.length === 0) continue
    ids.add(id)
    out.push({ id, name: name.trim().slice(0, CRM_CONTACT_FILTER_NAME_MAX), where: where as RecordsFilterGroup })
  }
  return out
}
