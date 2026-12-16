// Filter builder helpers (RecordsFilterModal): the fields a filter can name,
// the empty rule for a field and operator, whether a tree is complete enough
// to save, and a name a tree suggests for itself.
import {
  isRecordsFilterGroup,
  recordsFilterOpLabel,
  recordsFilterOpsFor,
  recordsFilterValueShape,
  RECORDS_FILTER_INTRINSIC_KINDS,
  type RecordsFilterExtraOp,
  type RecordsFilterGroup,
  type RecordsFilterRule,
  type RecordsFilterRuleOp
} from '../../client/filters'
import type { RecordsFieldSetting } from './field-kinds'

export interface RecordsFilterField {
  key: string
  label: string
  kind: string
  options: RecordsFieldSetting['options']
  target: string | null
  /** connection fields: the parent or children side of the type's hierarchy. */
  hierarchy?: 'parent' | 'children' | null
  /** ref fields: the ref source their values come from. */
  source?: string | null
  /** Operators the field's storage driver adds. */
  filterOps?: RecordsFilterExtraOp[]
  /** tags fields: GET endpoint answering `?q=` with the tags in use, `{ tags: string[] }`. */
  suggestUrl?: string | null
  /** user_select fields: the people records' type (contacts) they can name, searched as you type. */
  peopleType?: string | null
}

/** The builder's naming options a list page can pass through (RecordsFilterModal props). */
export interface RecordsFilterModalOptions {
  named?: boolean
  name?: string
  saveAsLabel?: string
}

const INTRINSIC_LABELS: Record<string, string> = {
  name: 'Name',
  status: 'Status',
  created_at: 'Created',
  updated_at: 'Updated',
  closed_at: 'Done'
}

/** Every field a filter can name: the record's own columns, then the type's fields. */
export function recordsFilterFields(fields: RecordsFieldSetting[]): RecordsFilterField[] {
  const out: RecordsFilterField[] = []
  for (const key of Object.keys(RECORDS_FILTER_INTRINSIC_KINDS)) {
    const declared = fields.find(f => f.key === key || f.column === key)
    out.push({
      key,
      label: declared?.label ?? INTRINSIC_LABELS[key]!,
      kind: declared?.kind ?? RECORDS_FILTER_INTRINSIC_KINDS[key]!,
      options: declared?.options ?? null,
      target: null
    })
  }
  for (const field of fields) {
    if (field.hidden || field.orphan || field.column || out.some(f => f.key === field.key)) continue
    if (recordsFilterOpsFor(field).length === 0) continue
    out.push({
      key: field.key,
      label: field.label,
      kind: field.kind,
      options: field.options,
      target: field.target,
      hierarchy: field.hierarchy ?? null,
      source: field.source ?? null,
      peopleType: field.peopleType ?? null,
      ...(field.filterOps?.length ? { filterOps: field.filterOps } : {})
    })
  }
  return out
}

/** A rule for `field` with `op` and that op's empty value; a driver's operator starts on its first choices. */
export function recordsEmptyRule(field: RecordsFilterField, op: RecordsFilterRuleOp): RecordsFilterRule {
  const key = field.key
  switch (recordsFilterValueShape(op)) {
    case 'none': return { field: key, op }
    case 'list': return { field: key, op, value: [] }
    case 'range': return { field: key, op, value: ['', ''] }
    case 'choices': {
      const params = field.filterOps?.find(o => o.op === op)?.params ?? []
      return { field: key, op, value: Object.fromEntries(params.map(p => [p.key, p.choices[0]?.value ?? ''])) }
    }
    default: return { field: key, op, value: field.kind === 'boolean' ? true : op === 'next_days' ? 7 : '' }
  }
}

function ruleComplete(rule: RecordsFilterRule): boolean {
  const filled = (v: unknown) => v !== undefined && v !== null && v !== ''
  switch (recordsFilterValueShape(rule.op)) {
    case 'none': return true
    case 'list': return Array.isArray(rule.value) && rule.value.length > 0
    case 'range': return Array.isArray(rule.value) && rule.value.length === 2 && rule.value.every(filled)
    case 'choices': return typeof rule.value === 'object' && rule.value !== null && Object.values(rule.value).every(filled)
    default: return filled(rule.value)
  }
}

/** Every rule has its value, and no group is empty. */
export function recordsFilterComplete(group: RecordsFilterGroup): boolean {
  return group.rules.every(node => isRecordsFilterGroup(node)
    ? node.rules.length > 0 && recordsFilterComplete(node)
    : ruleComplete(node))
}

// Fields whose values are ids, which a name can't show readably.
const ID_VALUED_KINDS = new Set(['user_select', 'connection', 'ref'])
// Operators that read as "<field>: <values>".
const PLAIN_OPS = new Set(['is', 'any_of', 'all_of', 'contains', 'eq', 'on', 'under'])
const SUGGESTED_NAME_MAX = 60

function firstRule(group: RecordsFilterGroup): RecordsFilterRule | null {
  for (const node of group.rules) {
    const rule = isRecordsFilterGroup(node) ? firstRule(node) : node
    if (rule) return rule
  }
  return null
}

/** A short name for a filter from its first rule, e.g. "Tags: newsletter"; '' when there's none. */
export function recordsFilterSuggestedName(group: RecordsFilterGroup, fields: RecordsFilterField[]): string {
  const rule = firstRule(group)
  const field = rule ? fields.find(f => f.key === rule.field) : null
  if (!rule || !field) return ''
  const op = recordsFilterOpLabel(rule.op, field)
  const show = (v: unknown): string => {
    if (typeof v === 'boolean') return v ? 'Yes' : 'No'
    if (typeof v !== 'string' && typeof v !== 'number') return ''
    return field.options?.[String(v)]?.label ?? String(v)
  }
  let values: string[] = []
  const shape = recordsFilterValueShape(rule.op)
  if (shape === 'choices') {
    const params = field.filterOps?.find(o => o.op === rule.op)?.params ?? []
    const chosen = (rule.value ?? {}) as Record<string, unknown>
    values = params.map(p => p.choices.find(c => c.value === chosen[p.key])?.label ?? '')
  } else if (!ID_VALUED_KINDS.has(field.kind)) {
    if (shape === 'list' && Array.isArray(rule.value)) values = rule.value.map(show)
    else if (shape === 'range' && Array.isArray(rule.value)) values = [rule.value.map(show).join(' – ')]
    else if (shape === 'single') values = [show(rule.value)]
  }
  const text = values.filter(Boolean).join(', ')
  let name: string
  if (shape === 'none') name = `${field.label} ${op}`
  else if (!text) name = field.label
  else if (shape === 'choices') name = `${field.label} ${op}: ${text}`
  else name = PLAIN_OPS.has(rule.op) ? `${field.label}: ${text}` : `${field.label} ${op} ${text}`
  return name.length > SUGGESTED_NAME_MAX ? `${name.slice(0, SUGGESTED_NAME_MAX - 1)}…` : name
}
