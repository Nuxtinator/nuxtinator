// The filter tree: a group of rules and nested groups, each group matching
// all or any of its children. The records list engine compiles it
// (`RecordsListOpts.where`) and the views filter builder edits it. Rules
// address a record's own fields; `@me` in a people rule means whoever is
// looking. The operator catalog below decides which operators each field
// kind offers, on the server and in the builder alike. A storage driver may
// add operators of its own to its fields (`RecordsFilterExtraOp`), and so may
// a kind another layer registers.

import { getRecordsFieldKind } from './registered-kinds'

export type RecordsFilterOp =
  | 'is'
  | 'is_not'
  | 'any_of'
  | 'none_of'
  | 'all_of'
  | 'contains'
  | 'empty'
  | 'not_empty'
  | 'before'
  | 'after'
  | 'on'
  | 'between'
  | 'past'
  | 'today'
  | 'this_week'
  | 'next_days'
  | 'eq'
  | 'lt'
  | 'gt'
  | 'under'

/** A kernel operator, or one a field's storage driver adds. */
export type RecordsFilterRuleOp = RecordsFilterOp | (string & {})

export interface RecordsFilterRule {
  field: string
  op: RecordsFilterRuleOp
  /**
   * A scalar for single-value ops, a list for any/none/all of, [from, to] for
   * between, a number of days for next_days, and for a driver's operator an
   * object holding one choice per param.
   */
  value?: unknown
}

/**
 * An operator a storage driver adds to its fields, e.g. an address field's
 * consent. Its value is an object with one of the listed choices per param.
 */
export interface RecordsFilterExtraOp {
  op: string
  label: string
  params: Array<{
    key: string
    label: string
    choices: Array<{ value: string, label: string }>
  }>
}

export interface RecordsFilterGroup {
  match: 'all' | 'any'
  rules: RecordsFilterNode[]
}

export type RecordsFilterNode = RecordsFilterRule | RecordsFilterGroup

/** In a people rule's value: the person viewing. */
export const RECORDS_FILTER_ME = '@me'

/** Groups nest at most this deep below the top-level group. */
export const RECORDS_FILTER_MAX_DEPTH = 1

export function isRecordsFilterGroup(node: RecordsFilterNode): node is RecordsFilterGroup {
  return 'rules' in node
}

export const RECORDS_FILTER_OP_LABELS: Record<RecordsFilterOp, string> = {
  is: 'is',
  is_not: 'is not',
  any_of: 'is any of',
  none_of: 'is none of',
  all_of: 'has all of',
  contains: 'contains',
  empty: 'is empty',
  not_empty: 'is not empty',
  before: 'is before',
  after: 'is after',
  on: 'is on',
  between: 'is between',
  past: 'is in the past',
  today: 'is today',
  this_week: 'is this week',
  next_days: 'is in the next … days',
  eq: 'equals',
  lt: 'is less than',
  gt: 'is greater than',
  under: 'is anywhere under'
}

// What each op's value is: none, one value, a list, a [from, to] pair, or
// (a driver's operator) an object of chosen params.
export type RecordsFilterValueShape = 'none' | 'single' | 'list' | 'range' | 'choices'

export const RECORDS_FILTER_VALUE_SHAPE: Record<RecordsFilterOp, RecordsFilterValueShape> = {
  is: 'single',
  is_not: 'single',
  any_of: 'list',
  none_of: 'list',
  all_of: 'list',
  contains: 'single',
  empty: 'none',
  not_empty: 'none',
  before: 'single',
  after: 'single',
  on: 'single',
  between: 'range',
  past: 'none',
  today: 'none',
  this_week: 'none',
  next_days: 'single',
  eq: 'single',
  lt: 'single',
  gt: 'single',
  under: 'single'
}

/** Whether `op` is one of the kernel's own operators. */
export function isRecordsKernelFilterOp(op: string): op is RecordsFilterOp {
  return Object.hasOwn(RECORDS_FILTER_VALUE_SHAPE, op)
}

/** The value shape of any operator; a driver's operators take choices. */
export function recordsFilterValueShape(op: string): RecordsFilterValueShape {
  return isRecordsKernelFilterOp(op) ? RECORDS_FILTER_VALUE_SHAPE[op] : 'choices'
}

/** Filterable record columns every type has, whatever its fields. */
export const RECORDS_FILTER_INTRINSIC_KINDS: Record<string, 'text' | 'key_select' | 'datetime'> = {
  name: 'text',
  status: 'key_select',
  created_at: 'datetime',
  updated_at: 'datetime',
  closed_at: 'datetime'
}

const TEXT_OPS: RecordsFilterOp[] = ['contains', 'is', 'empty', 'not_empty']
const DATE_OPS: RecordsFilterOp[] = ['on', 'before', 'after', 'between', 'past', 'today', 'this_week', 'next_days', 'empty', 'not_empty']
const NUMBER_OPS: RecordsFilterOp[] = ['eq', 'lt', 'gt', 'between', 'empty', 'not_empty']

/**
 * The operators a field of `kind` offers, in the order the builder lists them.
 * A registered kind offers those of the text, number or date family it
 * compares as, and only empty / not empty when it doesn't compare.
 */
export function recordsFilterOps(kind: string): RecordsFilterOp[] {
  switch (kind) {
    case 'text':
    case 'textarea':
      return TEXT_OPS
    case 'rich_text':
      return ['contains', 'empty', 'not_empty']
    case 'key_select':
      return ['is', 'is_not', 'any_of', 'none_of', 'empty', 'not_empty']
    case 'multi_select':
    case 'tags':
      return ['any_of', 'all_of', 'none_of', 'empty', 'not_empty']
    case 'link':
      return ['contains', 'empty', 'not_empty']
    case 'user_select':
      return ['is', 'any_of', 'none_of', 'empty', 'not_empty']
    case 'date':
    case 'datetime':
      return DATE_OPS
    case 'number':
      return NUMBER_OPS
    case 'boolean':
      return ['is']
    case 'connection':
      return ['any_of', 'none_of', 'empty', 'not_empty']
    case 'communication_channel':
      return ['contains', 'empty', 'not_empty']
    case 'attachments':
      return ['empty', 'not_empty']
    case 'ref':
      return ['is', 'is_not', 'empty', 'not_empty']
    default: {
      const registered = getRecordsFieldKind(kind)
      if (!registered) return []
      switch (registered.compare?.as) {
        case 'text': return TEXT_OPS
        case 'number': return NUMBER_OPS
        case 'date': return DATE_OPS
        default: return ['empty', 'not_empty']
      }
    }
  }
}

/**
 * The operators `field` offers: its kind's, plus "is anywhere under" on the
 * parent field of a hierarchy, which matches at any depth, plus any its
 * storage driver adds.
 */
export function recordsFilterOpsFor(field: {
  kind: string
  hierarchy?: string | null
  filterOps?: RecordsFilterExtraOp[] | null
}): RecordsFilterRuleOp[] {
  const ops: RecordsFilterRuleOp[] = recordsFilterOps(field.kind)
  const withUnder = field.kind === 'connection' && field.hierarchy === 'parent' ? [...ops, 'under'] : ops
  return [...withUnder, ...(field.filterOps ?? []).map(o => o.op)]
}

/** An operator's label, a driver's own from `field` when it isn't the kernel's. */
export function recordsFilterOpLabel(op: string, field?: { filterOps?: RecordsFilterExtraOp[] | null } | null): string {
  if (isRecordsKernelFilterOp(op)) return RECORDS_FILTER_OP_LABELS[op]
  return field?.filterOps?.find(o => o.op === op)?.label ?? op
}

/** The number of rules in a tree, counting into groups. */
export function recordsFilterRuleCount(group: RecordsFilterGroup | null | undefined): number {
  if (!group) return 0
  let n = 0
  for (const node of group.rules) n += isRecordsFilterGroup(node) ? recordsFilterRuleCount(node) : 1
  return n
}
