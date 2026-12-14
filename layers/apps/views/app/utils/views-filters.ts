// The values a new record needs to match a view's filters. The filter
// builder itself is the records layer's (RecordsFilterModal).
import {
  isRecordsFilterGroup,
  isRecordsLayerFieldKind,
  RECORDS_FILTER_ME
} from '#records'
import type {
  RecordsFieldSetting,
  RecordsFilterGroup,
  RecordsFilterRule
} from '#records/client'

const LIST_KINDS = new Set(['multi_select', 'tags', 'connection'])
const PREFILL_SKIP = new Set(['name', 'created_at', 'updated_at', 'closed_at'])

/**
 * Field values a new record needs to match the given filters: one value for
 * each rule that pins its field (is, any of, all of, on, is empty, and
 * "anywhere under", which a direct child satisfies), read
 * through "all" groups and single-rule "any" groups. Later filters win on
 * single-value fields and on a record's parent; other list fields collect
 * every pinned value.
 */
export function viewsFilterPrefill(
  filters: Array<RecordsFilterGroup | null | undefined>,
  fields: RecordsFieldSetting[],
  userId: string | null
): Record<string, unknown> {
  const out: Record<string, unknown> = {}
  const apply = (rule: RecordsFilterRule) => {
    if (PREFILL_SKIP.has(rule.field)) return
    const def = fields.find(f => !f.orphan && (f.key === rule.field || f.column === rule.field))
    // A registered kind's rule pins only the part of its value it compares, never a whole value.
    if (!def || def.column === 'name' || isRecordsLayerFieldKind(def.kind)) return
    const resolve = (v: unknown) => def.kind === 'user_select' && v === RECORDS_FILTER_ME ? userId : v
    const list = LIST_KINDS.has(def.kind) || (def.kind === 'user_select' && !!def.multiple)
    const values = Array.isArray(rule.value) ? rule.value.map(resolve) : [resolve(rule.value)]
    if (values.some(v => v === null || v === undefined)) return
    let pinned: unknown[]
    switch (rule.op) {
      case 'is':
      case 'eq':
      case 'on':
      case 'under':
        pinned = values
        break
      case 'any_of':
        pinned = values.slice(0, 1)
        break
      case 'all_of':
        pinned = values
        break
      case 'empty':
        if (!list) out[def.key] = null
        return
      default:
        return
    }
    if (!list) {
      out[def.key] = pinned[0]
      return
    }
    const current = def.hierarchy !== 'parent' && Array.isArray(out[def.key]) ? out[def.key] as unknown[] : []
    out[def.key] = [...new Set([...current, ...pinned.slice(0, def.hierarchy === 'parent' ? 1 : undefined)])]
  }
  const walk = (group: RecordsFilterGroup) => {
    if (group.match === 'any' && group.rules.length !== 1) return
    for (const node of group.rules) {
      if (isRecordsFilterGroup(node)) walk(node)
      else apply(node)
    }
  }
  for (const filter of filters) if (filter) walk(filter)
  return out
}
