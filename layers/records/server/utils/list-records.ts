// The records list engine — filter/sort/search compilation over the storage
// classes, plus the record-visibility rule shared by every read path.
//
// Filters and sorts address logical field keys; the compiler routes each to
// its physical home (see `storageOf` in #records): promoted columns become direct
// WHERE clauses, jsonb keys compare through data->>'key' with a kind-aware
// cast (number ::numeric, date/datetime ::timestamptz, boolean ::boolean),
// and the relational storages (entries, user refs, connections, attachments)
// compile to EXISTS subqueries; driver-backed storages (channels) compile through their
// registered driver. The intrinsic record columns — name, status,
// updated_at, created_at, closed_at — are always addressable, even on
// admin-created types that have no code manifest.
//
// Visibility: a caller without <type>.view_all sees only records they created
// (records_entries.created_by), records shared with them (records_shares), or
// records naming them in an access-granting people field (an assignee,
// records_user_refs), plus
// whatever registered visibility sources grant (records on boards they can
// open) for types that allow it. On a type with a hierarchy, a caller who
// sees a record by any of those also sees every record under it.
// Routes never inline these clauses — they go through `listRecords` /
// `assertRecordVisible`.

import { sql } from 'kysely'
import type { Expression, ExpressionBuilder, RawBuilder, SqlBool, Transaction } from 'kysely'
import { z } from 'zod'
import type { Database } from '#core/server/database/schema'
import { isAppEnabledForCurrentOrg, type TenantContext } from '#tenant/server'
import { APP_TEAM_GATE_MESSAGE, isAppOpenToUser } from '#core/server/utils/groups'
import { getRecordsFieldKind, isRecordsLayerFieldKind, isRecordsPersonRef, recordsMissingKindMessage, recordsPersonRefId, type RecordsFieldKindCompare } from '#records'
import { getRecordType, getRecordTypes, getRecordTypeFields, recordsAccessGrantingKeys, recordsAncestorTypes, recordsConnectionReverseKeys, recordsStatusDefault, type RecordsFieldSetting, type RecordTypeSetting } from './definition-settings'
import { resolveTypePermission } from './type-permissions'
import { anyAncestor } from './ancestors'
import { heldRecordsSetting } from './held-settings'
import type { RecordRow } from './record-storage'
import { readRecordsPeopleValues, recordsPeopleTypeKey } from './people-refs'
import {
  isRecordsFilterGroup,
  isRecordsKernelFilterOp,
  recordsFilterOpsFor,
  recordsFilterValueShape,
  RECORDS_FILTER_INTRINSIC_KINDS,
  RECORDS_FILTER_MAX_DEPTH,
  RECORDS_FILTER_ME,
  type RecordsFilterExtraOp,
  type RecordsFilterGroup,
  type RecordsFilterRule
} from '../../client/filters'
import {
  getRecordsFieldKindServer,
  getRecordsStorageDriver,
  getRecordsStorageDrivers,
  getRecordsVisibilitySources,
  type RecordsFilterCond
} from './records-registry'

type Tx = Transaction<Database>
type Eb = ExpressionBuilder<Database, 'records_entries'>

export interface RecordsListOpts {
  /**
   * Keyed by field key. A bare value filters by equality (null = "empty");
   * an object supports { in, contains, gte, lte }, ANDed when combined.
   */
  filters?: Record<string, unknown>
  /**
   * Filter trees, each one ANDed with the others and with `filters` (a view's
   * base filter plus its tab's). Validated against the type's fields first.
   */
  where?: RecordsFilterGroup[]
  /**
   * Leaves `where` rules on fields whose kind's layer isn't loaded out
   * instead of refusing them, so a saved filter keeps loading.
   */
  skipUnavailableKinds?: boolean
  /**
   * Restrict to specific record ids. Visibility and filters still apply —
   * this is "list these records if I may see them", not raw hydration.
   */
  ids?: string[]
  /** Text search over record names, driver-backed values (addresses) and the type's searchable fields. */
  q?: string
  /** Leaves out records whose status is one of these (records with no status stay). */
  excludeStatuses?: string[]
  /** Field key — or created_at / updated_at / closed_at, or position (the order under each parent) — to sort by. */
  sort?: string
  dir?: 'asc' | 'desc'
  limit?: number
  offset?: number
  /**
   * Fields that aren't the type's own (a view's fields), addressable by
   * filter trees and sort like the type's fields.
   */
  virtualFields?: RecordsVirtualField[]
  /** Orders by this expression over `records_entries` before the sort, empty values last (a view's hand-set order). */
  orderFirst?: RawBuilder<unknown>
}

/**
 * A field kept outside the record (by another layer) that list queries can
 * still filter and sort on. Single-value kinds keep a jsonb scalar, every
 * other kind a jsonb array (people as user ids, files as file ids).
 */
export interface RecordsVirtualField {
  def: RecordsFieldSetting
  /** The field's jsonb value for the current `records_entries` row, null when unset. */
  value: () => RawBuilder<unknown>
}

/** Kinds a virtual field stores as one jsonb scalar; the rest store a jsonb array. */
export const RECORDS_VIRTUAL_SCALAR_KINDS = new Set(['text', 'textarea', 'rich_text', 'number', 'boolean', 'date', 'datetime', 'key_select'])

export type RecordListItem = RecordRow & {
  /** User ids referenced through user fields — the assignment summary. */
  assignedTo: string[]
}

export interface RecordsListResult {
  items: RecordListItem[]
  total: number
}

const DEFAULT_LIMIT = 25
const MAX_LIMIT = 100

/** The sort key that lists records in the order set under their parent (child-order.ts). */
export const RECORDS_POSITION_KEY = 'position'

const uuidSchema = z.string().uuid()

// Op-object filter form; a bare scalar is shorthand for equality.
const filterOpSchema = z.object({
  in: z.array(z.union([z.string(), z.number(), z.boolean()])).optional(),
  contains: z.string().optional(),
  gte: z.union([z.string(), z.number()]).optional(),
  lte: z.union([z.string(), z.number()]).optional()
}).strict()

function badFilter(key: string, message: string): never {
  throw createError({ statusCode: 400, statusMessage: `${key}: ${message}` })
}

type FilterCond = RecordsFilterCond

function parseFilterConds(key: string, raw: unknown): FilterCond[] {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return [{ op: 'eq', value: raw }]
  }
  const parsed = filterOpSchema.safeParse(raw)
  if (!parsed.success) badFilter(key, 'expected a value or { in, contains, gte, lte }')
  const conds: FilterCond[] = []
  if (parsed.data.in !== undefined) conds.push({ op: 'in', values: parsed.data.in })
  if (parsed.data.contains !== undefined) conds.push({ op: 'contains', value: parsed.data.contains })
  if (parsed.data.gte !== undefined) conds.push({ op: 'gte', value: parsed.data.gte })
  if (parsed.data.lte !== undefined) conds.push({ op: 'lte', value: parsed.data.lte })
  if (conds.length === 0) badFilter(key, 'empty filter')
  return conds
}

// ILIKE's default escape character is backslash.
function likePattern(value: string): string {
  return `%${value.replace(/[\\%_]/g, m => `\\${m}`)}%`
}

// Comparison RHS coerced to the field's kind so the kind-cast LHS meets a
// compatible parameter (and garbage turns into a clean 400, not a SQL error).
function coerceComparable(def: RecordsFieldSetting, raw: unknown): string | number | boolean {
  switch (comparesAs(def)) {
    case 'number': {
      const n = typeof raw === 'number' ? raw : Number(raw)
      if (typeof raw === 'boolean' || !Number.isFinite(n)) badFilter(def.key, 'expected a number')
      return n
    }
    case 'boolean': {
      if (typeof raw === 'boolean') return raw
      if (raw === 'true') return true
      if (raw === 'false') return false
      badFilter(def.key, 'expected a boolean')
      break
    }
    case 'date':
    case 'datetime': {
      const parsed = z.string().safeParse(raw)
      if (!parsed.success || Number.isNaN(Date.parse(parsed.data))) badFilter(def.key, 'expected a date string')
      return parsed.data
    }
    default:
      return String(raw)
  }
}

// data->>'key' — text form of a jsonb value (missing keys read as NULL).
function jsonbText(key: string): RawBuilder<string | null> {
  return sql`data->>${key}`
}

// A registered kind compares the part of its value its compare path names.
// Sorting or comparing a kind that doesn't compare, or whose layer isn't
// loaded, is refused.
function registeredCompare(def: RecordsFieldSetting): RecordsFieldKindCompare {
  const kind = getRecordsFieldKind(def.kind)
  if (!kind) badFilter(def.key, recordsMissingKindMessage(def))
  if (!kind.compare) badFilter(def.key, `${kind.label} fields can't be sorted or compared`)
  return kind.compare
}

// The built-in kind a field compares like: a registered kind's compare
// family, otherwise its own kind.
function comparesAs(def: RecordsFieldSetting): string {
  if (!isRecordsLayerFieldKind(def.kind)) return def.kind
  const as = registeredCompare(def).as
  return as === 'number' ? 'number' : as === 'date' ? 'datetime' : 'text'
}

// The text a jsonb field's comparisons read: the value, or for a registered
// kind the part of it at its compare path.
function valueText(def: RecordsFieldSetting): RawBuilder<string | null> {
  if (!isRecordsLayerFieldKind(def.kind)) return jsonbText(def.key)
  return sql`data #>> ${sql.val([def.key, ...(registeredCompare(def).path ?? [])])}::text[]`
}

// The scalar comparison/sort expression for a promoted or jsonb field, cast
// to the value's native type so comparisons and ORDER BY behave numerically /
// chronologically instead of lexically.
function scalarExpr(def: RecordsFieldSetting): RawBuilder<unknown> {
  if (def.storage === 'promoted') {
    if (def.column === 'name') return sql.ref('records_entries.name')
    // An unset status reads as the type's default, so filters and sorts match what's shown.
    return typeof def.default === 'string'
      ? sql`coalesce(records_entries.status, ${def.default})`
      : sql.ref('records_entries.status')
  }
  const text = valueText(def)
  switch (comparesAs(def)) {
    case 'number':
      return sql`(${text})::numeric`
    case 'boolean':
      return sql`(${text})::boolean`
    case 'date':
    case 'datetime':
      return sql`(${text})::timestamptz`
    default:
      return text
  }
}

const TEXT_KINDS = new Set(['text', 'textarea', 'rich_text', 'key_select'])
const RANGE_KINDS = new Set(['number', 'date', 'datetime'])

function scalarCond(eb: Eb, def: RecordsFieldSetting, cond: FilterCond): Expression<SqlBool> {
  // A registered kind is empty when its value isn't there, whether or not it compares.
  if (cond.op === 'eq' && cond.value === null && isRecordsLayerFieldKind(def.kind)) {
    if (!getRecordsFieldKind(def.kind)) badFilter(def.key, recordsMissingKindMessage(def))
    return eb(sql`data -> ${def.key}`, 'is', null)
  }
  const lhs = scalarExpr(def)
  switch (cond.op) {
    case 'eq':
      if (cond.value === null) return eb(lhs, 'is', null)
      return eb(lhs, '=', coerceComparable(def, cond.value))
    case 'in': {
      if (cond.values.length === 0) return sql<SqlBool>`false`
      return eb(lhs, 'in', cond.values.map(v => coerceComparable(def, v)))
    }
    case 'contains': {
      if (def.storage !== 'promoted' && !TEXT_KINDS.has(comparesAs(def))) {
        badFilter(def.key, `'contains' is not supported for ${def.kind} fields`)
      }
      const textLhs = def.storage === 'promoted' ? lhs : valueText(def)
      return eb(textLhs, 'ilike', likePattern(cond.value))
    }
    case 'gte':
    case 'lte': {
      if (!RANGE_KINDS.has(comparesAs(def))) {
        badFilter(def.key, `'${cond.op}' is not supported for ${def.kind} fields`)
      }
      return eb(lhs, cond.op === 'gte' ? '>=' : '<=', coerceComparable(def, cond.value))
    }
  }
}

function entriesCond(eb: Eb, def: RecordsFieldSetting, cond: FilterCond): Expression<SqlBool> {
  const base = eb.selectFrom('records_field_entries as fe')
    .select('fe.id')
    .whereRef('fe.record_id', '=', 'records_entries.id')
    .where('fe.field_key', '=', def.key)
  switch (cond.op) {
    case 'eq':
      // null = "the field has no entries at all".
      if (cond.value === null) return eb.not(eb.exists(base))
      return eb.exists(base.where('fe.normalized_value', '=', String(cond.value).trim()))
    case 'in': {
      if (cond.values.length === 0) return sql<SqlBool>`false`
      return eb.exists(base.where('fe.normalized_value', 'in', cond.values.map(v => String(v).trim())))
    }
    case 'contains':
      return eb.exists(base.where('fe.normalized_value', 'ilike', likePattern(cond.value)))
    default:
      badFilter(def.key, `'${cond.op}' is not supported for multi-value fields`)
  }
}

// Values are user ids and `record:<id>` people refs (contacts), matched in
// records_user_refs and records_person_refs. Without `people` (the people
// type is unavailable) contacts match nothing, as lists don't show them.
function userRefsCond(eb: Eb, def: RecordsFieldSetting, cond: FilterCond, people: boolean): Expression<SqlBool> {
  const users = eb.selectFrom('records_user_refs as fu')
    .select('fu.user_id')
    .whereRef('fu.record_id', '=', 'records_entries.id')
    .where('fu.field_key', '=', def.key)
  const persons = eb.selectFrom('records_person_refs as fp')
    .select('fp.person_id')
    .whereRef('fp.record_id', '=', 'records_entries.id')
    .where('fp.field_key', '=', def.key)
  // uuid columns reject malformed parameters with a SQL error, so validate up
  // front and 400 instead.
  const asId = (v: unknown): string => {
    const parsed = uuidSchema.safeParse(isRecordsPersonRef(v) ? recordsPersonRefId(v) : v)
    if (!parsed.success) badFilter(def.key, 'expected a user id')
    return parsed.data
  }
  const matching = (values: unknown[]): Expression<SqlBool> => {
    const userIds = values.filter(v => !isRecordsPersonRef(v)).map(asId)
    const personIds = values.filter(isRecordsPersonRef).map(asId)
    const legs: Expression<SqlBool>[] = []
    if (userIds.length > 0) legs.push(eb.exists(users.where('fu.user_id', 'in', userIds)))
    if (people && personIds.length > 0) legs.push(eb.exists(persons.where('fp.person_id', 'in', personIds)))
    if (legs.length === 0) return sql<SqlBool>`false`
    return legs.length === 1 ? legs[0]! : eb.or(legs)
  }
  switch (cond.op) {
    case 'eq':
      if (cond.value === null) {
        return people ? eb.and([eb.not(eb.exists(users)), eb.not(eb.exists(persons))]) : eb.not(eb.exists(users))
      }
      return matching([cond.value])
    case 'in': {
      if (cond.values.length === 0) return sql<SqlBool>`false`
      return matching(cond.values)
    }
    default:
      badFilter(def.key, `'${cond.op}' is not supported for user fields`)
  }
}

// "Records whose <field> includes record X", over the rows the field wrote
// and the rows its reverse pair wrote from the other side.
function connectionsCond(eb: Eb, typeKey: string, def: RecordsFieldSetting, cond: FilterCond): Expression<SqlBool> {
  const forward = eb.selectFrom('records_connections as fcn')
    .select('fcn.id')
    .whereRef('fcn.from_record_id', '=', 'records_entries.id')
    .where('fcn.field_key', '=', def.key)
  const reverseKeys = recordsConnectionReverseKeys(typeKey, def)
  const reverse = eb.selectFrom('records_connections as rcn')
    .select('rcn.id')
    .whereRef('rcn.to_record_id', '=', 'records_entries.id')
    .where('rcn.field_key', 'in', reverseKeys)
  const either = (f: Expression<SqlBool>, r: () => Expression<SqlBool>): Expression<SqlBool> =>
    reverseKeys.length > 0 ? eb.or([f, r()]) : f
  const asRecordId = (v: unknown): string => {
    const parsed = uuidSchema.safeParse(v)
    if (!parsed.success) badFilter(def.key, 'expected a record id')
    return parsed.data
  }
  switch (cond.op) {
    case 'eq': {
      if (cond.value === null) return eb.not(either(eb.exists(forward), () => eb.exists(reverse)))
      const id = asRecordId(cond.value)
      return either(
        eb.exists(forward.where('fcn.to_record_id', '=', id)),
        () => eb.exists(reverse.where('rcn.from_record_id', '=', id))
      )
    }
    case 'in': {
      if (cond.values.length === 0) return sql<SqlBool>`false`
      const ids = cond.values.map(asRecordId)
      return either(
        eb.exists(forward.where('fcn.to_record_id', 'in', ids)),
        () => eb.exists(reverse.where('rcn.from_record_id', 'in', ids))
      )
    }
    default:
      badFilter(def.key, `'${cond.op}' is not supported for connection fields`)
  }
}

// "Anywhere under record X": X is one of the record's ancestors.
function underCond(def: RecordsFieldSetting, value: unknown): Expression<SqlBool> {
  const parsed = uuidSchema.safeParse(value)
  if (!parsed.success) badFilter(def.key, 'expected a record id')
  return sql<SqlBool>`records_entries.ancestor_ids @> ARRAY[${parsed.data}::uuid]`
}

// Attachments filter by presence only: "has files" / "has none".
function attachmentsCond(eb: Eb, def: RecordsFieldSetting, cond: FilterCond): Expression<SqlBool> {
  const base = eb.selectFrom('records_attachments as fa')
    .select('fa.id')
    .whereRef('fa.record_id', '=', 'records_entries.id')
    .where('fa.field_key', '=', def.key)
  if (cond.op === 'eq' && cond.value === null) return eb.not(eb.exists(base))
  return badFilter(def.key, `'${cond.op}' is not supported for attachments fields`)
}

function driverCond(eb: Eb, def: RecordsFieldSetting, cond: FilterCond): Expression<SqlBool> {
  const driver = getRecordsStorageDriver(def.storage)
  if (!driver) badFilter(def.key, `no storage driver for ${def.storage} fields`)
  return driver.filter(eb, def, cond, { likePattern, badFilter })
}

function filterPredicate(eb: Eb, typeKey: string, def: RecordsFieldSetting, raw: unknown, people: boolean): Expression<SqlBool> {
  const conds = parseFilterConds(def.key, raw).map((cond) => {
    switch (def.storage) {
      case 'promoted':
      case 'jsonb':
        return scalarCond(eb, def, cond)
      case 'entries':
        return entriesCond(eb, def, cond)
      case 'user_refs':
        return userRefsCond(eb, def, cond, people)
      case 'connections':
        return connectionsCond(eb, typeKey, def, cond)
      case 'channels':
        return driverCond(eb, def, cond)
      case 'attachments':
        return attachmentsCond(eb, def, cond)
    }
  })
  return conds.length === 1 ? conds[0]! : eb.and(conds)
}

// ---------------------------------------------------------------------------
// Filter trees (RecordsListOpts.where)
// ---------------------------------------------------------------------------

const MAX_TREE_RULES = 50

// Which ops a field takes is checked per field (recordsFilterOpsFor), since
// storage drivers add their own.
const filterRuleSchema = z.object({
  field: z.string().min(1).max(80),
  op: z.string().min(1).max(40),
  value: z.unknown().optional()
}).strict()

type GroupInput = { match: 'all' | 'any', rules: Array<z.infer<typeof filterRuleSchema> | GroupInput> }

const filterGroupSchema: z.ZodType<GroupInput> = z.lazy(() => z.object({
  match: z.enum(['all', 'any']),
  rules: z.array(z.union([filterRuleSchema, filterGroupSchema])).max(MAX_TREE_RULES)
}).strict())

function badTree(message: string): never {
  throw createError({ statusCode: 400, statusMessage: `Invalid filter: ${message}` })
}

const TIMESTAMP_KEYS = new Set(['created_at', 'updated_at', 'closed_at'])

function timestampDef(key: string): RecordsFieldSetting {
  return { ...intrinsicColumnDef('name'), key, kind: 'datetime', column: undefined, label: key }
}

function resolveTreeDef(defsByKey: Map<string, RecordsFieldSetting>, key: string): RecordsFieldSetting | null {
  if (TIMESTAMP_KEYS.has(key)) return timestampDef(key)
  const def = resolveFieldDef(defsByKey, key)
  if (def && !defsByKey.has(key)) {
    return { ...def, kind: RECORDS_FILTER_INTRINSIC_KINDS[key] ?? def.kind }
  }
  return def
}

/** The operators a field takes beyond its kind's: its storage driver's, or its registered kind's. */
export function recordsExtraFilterOps(def: RecordsFieldSetting): RecordsFilterExtraOp[] {
  if (isRecordsLayerFieldKind(def.kind)) return getRecordsFieldKind(def.kind)?.filterOps ?? []
  return getRecordsStorageDriver(def.storage)?.filterOps?.(def) ?? []
}

function ruleValues(rule: RecordsFilterRule): unknown[] {
  if (!Array.isArray(rule.value)) badTree(`${rule.field}: '${rule.op}' needs a list of values`)
  return rule.value
}

// A filter tree without the rules on fields whose kind's layer isn't loaded.
function withoutUnavailableKindRules(raw: unknown, defsByKey: Map<string, RecordsFieldSetting>): unknown {
  if (typeof raw !== 'object' || raw === null || !Array.isArray((raw as { rules?: unknown }).rules)) return raw
  const group = raw as { rules: unknown[] }
  const rules = group.rules
    .filter((node) => {
      const field = (node as { field?: unknown } | null)?.field
      const kind = typeof field === 'string' ? defsByKey.get(field)?.kind : undefined
      return !kind || !isRecordsLayerFieldKind(kind) || !!getRecordsFieldKind(kind)
    })
    .map(node => withoutUnavailableKindRules(node, defsByKey))
  return { ...group, rules }
}

/**
 * Checks a filter tree's shape and every rule against the type's fields:
 * known field, an operator that field's kind offers, and a value of the
 * right shape. Values themselves are coerced (and 400 on garbage) when the
 * tree compiles.
 */
export function parseRecordsFilterGroup(
  raw: unknown,
  defs: RecordsFieldSetting[]
): RecordsFilterGroup {
  const parsed = filterGroupSchema.safeParse(raw)
  if (!parsed.success) badTree(parsed.error.issues[0]?.message ?? 'malformed')
  const defsByKey = new Map(defs.filter(d => !d.orphan).map(d => [d.key, d]))
  let count = 0
  const walk = (group: RecordsFilterGroup, depth: number) => {
    for (const node of group.rules) {
      if (isRecordsFilterGroup(node)) {
        if (depth >= RECORDS_FILTER_MAX_DEPTH) badTree('groups nest one level deep')
        walk(node, depth + 1)
        continue
      }
      if (++count > MAX_TREE_RULES) badTree(`at most ${MAX_TREE_RULES} rules`)
      const def = resolveTreeDef(defsByKey, node.field)
      if (!def) badTree(`unknown field "${node.field}"`)
      if (isRecordsLayerFieldKind(def.kind) && !getRecordsFieldKind(def.kind)) badTree(recordsMissingKindMessage(def))
      const extra = recordsExtraFilterOps(def)
      if (!recordsFilterOpsFor({ ...def, filterOps: extra }).includes(node.op)) {
        badTree(`${node.field}: '${node.op}' is not available for ${def.kind} fields`)
      }
      const shape = recordsFilterValueShape(node.op)
      if (shape === 'none' && node.value !== undefined) badTree(`${node.field}: '${node.op}' takes no value`)
      if (shape === 'single' && (node.value === undefined || node.value === null || Array.isArray(node.value))) {
        badTree(`${node.field}: '${node.op}' needs one value`)
      }
      if (shape === 'list' && (!Array.isArray(node.value) || node.value.length === 0)) {
        badTree(`${node.field}: '${node.op}' needs at least one value`)
      }
      if (shape === 'range' && (!Array.isArray(node.value) || node.value.length !== 2)) {
        badTree(`${node.field}: '${node.op}' needs a from and a to value`)
      }
      if (shape === 'choices') {
        const params = extra.find(o => o.op === node.op)!.params.map(p => p.key)
        const value = node.value
        const ok = typeof value === 'object' && value !== null && !Array.isArray(value)
          && Object.keys(value).length === params.length
          && params.every(k => typeof (value as Record<string, unknown>)[k] === 'string')
        if (!ok) badTree(`${node.field}: '${node.op}' needs { ${params.join(', ')} }`)
      }
    }
  }
  const group = parsed.data as RecordsFilterGroup
  walk(group, 0)
  return group
}

// The left-hand side a scalar rule compares: a record column, a timestamp, or
// a kind-cast jsonb value.
function treeScalarLhs(def: RecordsFieldSetting): RawBuilder<unknown> {
  if (TIMESTAMP_KEYS.has(def.key) && def.storage === 'promoted' && !def.column) {
    return sql.ref(`records_entries.${def.key}`)
  }
  return scalarExpr(def)
}

const DATE_KINDS = new Set(['date', 'datetime'])

// next_days counts today, so "the next 7 days" is today and the six after it.
function nextDays(def: RecordsFieldSetting, raw: unknown): number {
  const n = typeof raw === 'number' ? raw : Number(raw)
  if (!Number.isInteger(n) || n < 1 || n > 366) badFilter(def.key, 'expected a number of days from 1 to 366')
  return n
}

function scalarRule(
  eb: Eb,
  def: RecordsFieldSetting,
  rule: RecordsFilterRule,
  override?: { lhs: RawBuilder<unknown>, text: RawBuilder<unknown> }
): Expression<SqlBool> {
  // A registered kind's value is empty when it isn't there at all, whatever its compare path.
  if (!override && isRecordsLayerFieldKind(def.kind) && (rule.op === 'empty' || rule.op === 'not_empty')) {
    const absent = eb(sql`data -> ${def.key}`, 'is', null)
    return rule.op === 'empty' ? absent : eb.not(absent)
  }
  const lhs = override?.lhs ?? treeScalarLhs(def)
  const textLike = def.kind === 'text' || def.kind === 'textarea' || def.kind === 'rich_text'
  const empty = (): Expression<SqlBool> => textLike
    ? eb.or([eb(lhs, 'is', null), eb(lhs, '=', '')])
    : eb(lhs, 'is', null)
  // Dates compare by calendar day, so "on 2026-11-05" matches any time that day.
  const day = (v: unknown) => sql`(${coerceComparable(def, v)})::date`
  const dayLhs = sql`(${lhs})::date`
  switch (rule.op) {
    case 'empty': return empty()
    case 'not_empty': return eb.not(empty())
    case 'is':
    case 'eq':
      return eb(lhs, '=', coerceComparable(def, rule.value))
    case 'is_not':
      return eb.or([eb(lhs, 'is', null), eb(lhs, '<>', coerceComparable(def, rule.value))])
    case 'any_of':
      return eb(lhs, 'in', ruleValues(rule).map(v => coerceComparable(def, v)))
    case 'none_of':
      return eb.or([eb(lhs, 'is', null), eb(lhs, 'not in', ruleValues(rule).map(v => coerceComparable(def, v)))])
    case 'contains':
      return eb(override?.text ?? (def.storage === 'promoted' ? lhs : valueText(def)), 'ilike', likePattern(String(rule.value)))
    case 'on': return eb(dayLhs, '=', day(rule.value))
    case 'before': return eb(dayLhs, '<', day(rule.value))
    case 'after': return eb(dayLhs, '>', day(rule.value))
    // Relative to today; weeks start on Monday.
    case 'past': return eb(dayLhs, '<', sql`current_date`)
    case 'today': return eb(dayLhs, '=', sql`current_date`)
    case 'this_week': return eb.and([
      eb(dayLhs, '>=', sql`date_trunc('week', current_date)::date`),
      eb(dayLhs, '<', sql`(date_trunc('week', current_date) + interval '7 days')::date`)
    ])
    case 'next_days': return eb.and([
      eb(dayLhs, '>=', sql`current_date`),
      eb(dayLhs, '<', sql`current_date + ${nextDays(def, rule.value)}::int`)
    ])
    case 'lt': return eb(lhs, '<', coerceComparable(def, rule.value))
    case 'gt': return eb(lhs, '>', coerceComparable(def, rule.value))
    case 'between': {
      const [from, to] = ruleValues(rule)
      if (DATE_KINDS.has(comparesAs(def))) return eb.and([eb(dayLhs, '>=', day(from)), eb(dayLhs, '<=', day(to))])
      return eb.and([eb(lhs, '>=', coerceComparable(def, from)), eb(lhs, '<=', coerceComparable(def, to))])
    }
    default:
      return badTree(`${def.key}: '${rule.op}' is not available for ${def.kind} fields`)
  }
}

// Multi-value storages: each op is an EXISTS over the field's rows, built from
// the per-storage single conditions.
function multiRule(
  eb: Eb,
  def: RecordsFieldSetting,
  rule: RecordsFilterRule,
  cond: (c: FilterCond) => Expression<SqlBool>,
  resolve: (v: unknown) => unknown = v => v
): Expression<SqlBool> {
  const list = () => ruleValues(rule).map(v => resolve(v) as string)
  switch (rule.op) {
    case 'empty': return cond({ op: 'eq', value: null })
    case 'not_empty': return eb.not(cond({ op: 'eq', value: null }))
    case 'is': return cond({ op: 'eq', value: resolve(rule.value) })
    case 'any_of': return cond({ op: 'in', values: list() })
    case 'none_of': return eb.not(cond({ op: 'in', values: list() }))
    case 'all_of': return eb.and(list().map(value => cond({ op: 'eq', value })))
    case 'contains': return cond({ op: 'contains', value: String(rule.value) })
    default:
      return badTree(`${def.key}: '${rule.op}' is not available for ${def.kind} fields`)
  }
}

// A virtual scalar's comparison expression: its jsonb text, cast to the kind.
function virtualScalarExpr(vf: RecordsVirtualField): RawBuilder<unknown> {
  const text = sql`(${vf.value()} #>> '{}')`
  switch (vf.def.kind) {
    case 'number': return sql`(${text})::numeric`
    case 'boolean': return sql`(${text})::boolean`
    case 'date':
    case 'datetime': return sql`(${text})::timestamptz`
    default: return text
  }
}

// One condition over a virtual list field's jsonb array.
function virtualListCond(eb: Eb, vf: RecordsVirtualField, cond: FilterCond): Expression<SqlBool> {
  const list = sql`coalesce(${vf.value()}, '[]'::jsonb)`
  switch (cond.op) {
    case 'eq':
      if (cond.value === null) return sql<SqlBool>`jsonb_array_length(${list}) = 0`
      return sql<SqlBool>`${list} @> jsonb_build_array(${String(cond.value)}::text)`
    case 'in': {
      if (cond.values.length === 0) return sql<SqlBool>`false`
      return sql<SqlBool>`${list} ?| ${sql.val(cond.values.map(String))}::text[]`
    }
    case 'contains':
      // Links are { url, label } objects: match their text, never their keys.
      if (vf.def.kind === 'link') {
        return sql<SqlBool>`exists (select 1 from jsonb_array_elements(${list}) as e(v)
          where coalesce(e.v ->> 'url', '') ilike ${likePattern(cond.value)}
             or coalesce(e.v ->> 'label', '') ilike ${likePattern(cond.value)})`
      }
      return sql<SqlBool>`exists (select 1 from jsonb_array_elements_text(${list}) as e(v) where e.v ilike ${likePattern(cond.value)})`
    default:
      return badFilter(vf.def.key, `'${cond.op}' is not supported for ${vf.def.kind} fields`)
  }
}

function compileVirtualRule(eb: Eb, vf: RecordsVirtualField, rule: RecordsFilterRule, userId: string): Expression<SqlBool> {
  if (RECORDS_VIRTUAL_SCALAR_KINDS.has(vf.def.kind)) {
    return scalarRule(eb, vf.def, rule, { lhs: virtualScalarExpr(vf), text: sql`(${vf.value()} #>> '{}')` })
  }
  return multiRule(eb, vf.def, rule, c => virtualListCond(eb, vf, c), v => v === RECORDS_FILTER_ME ? userId : v)
}

function compileRule(eb: Eb, typeKey: string, def: RecordsFieldSetting, rule: RecordsFilterRule, userId: string, people: boolean): Expression<SqlBool> {
  if (rule.op === 'under') return underCond(def, rule.value)
  if (isRecordsLayerFieldKind(def.kind)) {
    if (!getRecordsFieldKind(def.kind)) badTree(recordsMissingKindMessage(def))
    if (!isRecordsKernelFilterOp(rule.op)) {
      const filterOp = getRecordsFieldKindServer(def.kind)?.filterOp
      if (!filterOp) badTree(`${def.key}: '${rule.op}' is not available for ${def.kind} fields`)
      return filterOp(eb, sql`data -> ${def.key}`, rule.op, rule.value as Record<string, string>, { likePattern, badFilter })
    }
  }
  if (!isRecordsKernelFilterOp(rule.op)) {
    const filterOp = getRecordsStorageDriver(def.storage)?.filterOp
    if (!filterOp) badTree(`${def.key}: '${rule.op}' is not available for ${def.kind} fields`)
    return filterOp(eb, def, rule.op, rule.value as Record<string, string>, { likePattern, badFilter })
  }
  switch (def.storage) {
    case 'promoted':
    case 'jsonb':
      return scalarRule(eb, def, rule)
    case 'entries':
      return multiRule(eb, def, rule, c => entriesCond(eb, def, c))
    case 'user_refs':
      return multiRule(eb, def, rule, c => userRefsCond(eb, def, c, people), v => v === RECORDS_FILTER_ME ? userId : v)
    case 'connections':
      return multiRule(eb, def, rule, c => connectionsCond(eb, typeKey, def, c))
    case 'channels':
      return multiRule(eb, def, rule, c => driverCond(eb, def, c))
    case 'attachments':
      return multiRule(eb, def, rule, c => attachmentsCond(eb, def, c))
  }
}

function compileFilterGroup(
  eb: Eb,
  typeKey: string,
  group: RecordsFilterGroup,
  defsByKey: Map<string, RecordsFieldSetting>,
  userId: string,
  people: boolean,
  virtual: Map<string, RecordsVirtualField> = new Map()
): Expression<SqlBool> {
  const parts = group.rules.map((node) => {
    if (isRecordsFilterGroup(node)) return compileFilterGroup(eb, typeKey, node, defsByKey, userId, people, virtual)
    const vf = virtual.get(node.field)
    if (vf) return compileVirtualRule(eb, vf, node, userId)
    const def = resolveTreeDef(defsByKey, node.field)
    if (!def) badTree(`unknown field "${node.field}"`)
    return compileRule(eb, typeKey, def, node, userId, people)
  })
  if (parts.length === 0) return sql<SqlBool>`true`
  return group.match === 'all' ? eb.and(parts) : eb.or(parts)
}

// Free-text search: record name, whatever driver-backed values each
// registered storage driver searches (raw or normalized addresses), so "555"
// or "jane@" find the contact, and the type's shown searchable fields (a
// registered kind's at its search path).
function qPredicate(eb: Eb, q: string, defs: RecordsFieldSetting[]): Expression<SqlBool> {
  const pattern = likePattern(q)
  const legs: Expression<SqlBool>[] = [eb('records_entries.name', 'ilike', pattern)]
  for (const driver of getRecordsStorageDrivers()) {
    if (driver.search) legs.push(driver.search(eb, pattern))
  }
  const needle = q.toLowerCase()
  for (const def of defs) {
    if (!def.searchable || def.hidden) continue
    if (isRecordsLayerFieldKind(def.kind)) {
      const search = getRecordsFieldKind(def.kind)?.search
      if (search) legs.push(eb(sql`data #>> ${sql.val([def.key, ...(search.path ?? [])])}::text[]`, 'ilike', pattern))
    } else if (def.storage === 'jsonb') {
      legs.push(eb(jsonbText(def.key), 'ilike', pattern))
    } else if (def.kind === 'tags') {
      legs.push(entriesCond(eb, def, { op: 'contains', value: q }))
    } else if (def.kind === 'multi_select') {
      // Entries hold option keys; match on the labels people see.
      const keys = Object.entries(def.options ?? {})
        .filter(([, option]) => option.label.toLowerCase().includes(needle))
        .map(([key]) => key)
      if (keys.length > 0) legs.push(entriesCond(eb, def, { op: 'in', values: keys }))
    }
  }
  return eb.or(legs)
}

/** Who may see a type's records without view_all, as visibilityPredicate needs it. */
export interface RecordsVisibilityScope {
  key: string
  boardsGrantVisibility: boolean
  /** People fields whose named users see the record (see recordsAccessGrantingKeys). */
  grantKeys: string[]
  /**
   * The types a record's ancestors can be of, when the type sits in a
   * hierarchy: whoever sees a record sees every record under it.
   */
  above?: RecordsAncestorScope[]
}

/** How one type's records are seen when they are the ancestor of another record. */
export interface RecordsAncestorScope {
  key: string
  boardsGrantVisibility: boolean
  grantKeys: string[]
  /** The caller sees every record of the type. */
  viewAll: boolean
}

// The ways `userId` sees the `records_entries` row in scope without view_all.
function directVisibility(
  eb: Eb,
  userId: string,
  type: Pick<RecordsVisibilityScope, 'key' | 'boardsGrantVisibility'>,
  grantKeys: string[]
): Expression<SqlBool> {
  const sources = type.boardsGrantVisibility
    ? getRecordsVisibilitySources().map(s => s.predicate(eb, { userId, typeKey: type.key }))
    : []
  const legs: Expression<SqlBool>[] = [
    // Creators always see their own records — without this leg, a caller
    // lacking view_all who creates a record of a type with no user-reference
    // field (most custom types) would lose sight of it the moment it saves.
    eb('records_entries.created_by', '=', userId),
    eb.exists(
      eb.selectFrom('records_shares as vs')
        .select('vs.record_id')
        .whereRef('vs.record_id', '=', 'records_entries.id')
        .where('vs.user_id', '=', userId)
    )
  ]
  if (grantKeys.length > 0) {
    legs.push(eb.exists(
      eb.selectFrom('records_user_refs as vu')
        .select('vu.record_id')
        .whereRef('vu.record_id', '=', 'records_entries.id')
        .where('vu.user_id', '=', userId)
        .where('vu.field_key', 'in', grantKeys)
    ))
  }
  return eb.or([...legs, ...sources])
}

export function visibilityPredicate(
  eb: Eb,
  userId: string,
  type: RecordsVisibilityScope
): Expression<SqlBool> {
  const direct = directVisibility(eb, userId, type, type.grantKeys)
  if (!type.above || type.above.length === 0) return direct
  // Inside anyAncestor, `records_entries` is the ancestor: each leg applies
  // the rule of the ancestor's own type.
  const seen = type.above.map(above => eb.and([
    eb('records_entries.record_type', '=', above.key),
    above.viewAll ? sql<SqlBool>`true` : directVisibility(eb, userId, above, above.grantKeys)
  ]))
  return eb.or([direct, anyAncestor(eb.or(seen))])
}

/**
 * The visibility scope of `typeKey`: its board rule, access-granting people
 * fields, and the types its records can sit under. With `ctx`, an ancestor
 * type the caller holds view_all on shows everything under its records.
 */
export async function recordsVisibilityScope(tx: Tx, typeKey: string, ctx?: TenantContext): Promise<RecordsVisibilityScope> {
  const types = await getRecordTypes(tx)
  const boards = (key: string) => types.find(t => t.key === key)?.boardsGrantVisibility ?? true
  const above: RecordsAncestorScope[] = []
  for (const key of await recordsAncestorTypes(tx, typeKey)) {
    above.push({
      key,
      boardsGrantVisibility: boards(key),
      grantKeys: await recordsAccessGrantingKeys(tx, key),
      viewAll: !!ctx && key !== typeKey && await resolveTypePermission(tx, ctx, key, 'view_all')
    })
  }
  return {
    key: typeKey,
    boardsGrantVisibility: boards(typeKey),
    grantKeys: await recordsAccessGrantingKeys(tx, typeKey),
    above
  }
}

// name/status are physical columns on every record row, so they stay
// filterable and sortable even on admin-created types with no code manifest
// (whose merged field defs may not declare them).
function intrinsicColumnDef(key: 'name' | 'status'): RecordsFieldSetting {
  return {
    key,
    kind: 'text',
    storage: 'promoted',
    column: key,
    label: key,
    required: false,
    hidden: false,
    order: 0,
    custom: false,
    orphan: false
  }
}

function resolveFieldDef(defsByKey: Map<string, RecordsFieldSetting>, key: string): RecordsFieldSetting | null {
  const def = defsByKey.get(key)
  if (def) return def
  if (key === 'name' || key === 'status') return intrinsicColumnDef(key)
  return null
}

// The rows of `typeKey` the caller can see that match `opts`' filters, before
// order and paging. Null when `opts.ids` leaves nothing to look for.
async function matchingRecords(tx: Tx, ctx: TenantContext, typeKey: string, opts: RecordsListOpts) {
  // Stale orphan rows describe nothing filterable; real fields only.
  const defs = (await getRecordTypeFields(tx, typeKey)).filter(d => !d.orphan)
  const defsByKey = new Map(defs.map(d => [d.key, d]))

  const people = defs.some(d => d.storage === 'user_refs') && !!(await recordsPeopleTypeKey(tx))
  const preds: Array<(eb: Eb) => Expression<SqlBool>> = []
  for (const [key, raw] of Object.entries(opts.filters ?? {})) {
    const def = resolveFieldDef(defsByKey, key)
    if (!def) throw createError({ statusCode: 400, statusMessage: `Unknown filter field: ${key}` })
    preds.push(eb => filterPredicate(eb, typeKey, def, raw, people))
  }
  const virtual = new Map((opts.virtualFields ?? []).map(vf => [vf.def.key, vf]))
  const treeDefs = [...defs, ...(opts.virtualFields ?? []).map(vf => vf.def)]
  for (const raw of opts.where ?? []) {
    const group = parseRecordsFilterGroup(opts.skipUnavailableKinds ? withoutUnavailableKindRules(raw, defsByKey) : raw, treeDefs)
    preds.push(eb => compileFilterGroup(eb, typeKey, group, defsByKey, ctx.userId, people, virtual))
  }
  if (opts.ids) {
    if (opts.ids.length === 0) return null
    for (const id of opts.ids) {
      if (!uuidSchema.safeParse(id).success) badFilter('ids', 'expected record uuids')
    }
    const ids = opts.ids
    preds.push(eb => eb('records_entries.id', 'in', ids))
  }
  const q = opts.q?.trim()
  if (q) preds.push(eb => qPredicate(eb, q, defs))
  const excluded = opts.excludeStatuses ?? []
  if (excluded.length > 0) {
    preds.push(eb => eb.or([
      eb('records_entries.status', 'is', null),
      eb('records_entries.status', 'not in', excluded)
    ]))
  }
  if (!(await resolveTypePermission(tx, ctx, typeKey, 'view_all'))) {
    const scope = await recordsVisibilityScope(tx, typeKey, ctx)
    preds.push(eb => visibilityPredicate(eb, ctx.userId, scope))
  }

  let base = tx.selectFrom('records_entries').where('record_type', '=', typeKey)
  for (const pred of preds) base = base.where(pred)
  return { base, defs, defsByKey, virtual }
}

/** The ids among `opts.ids` that match `opts`' filters and the caller can see. */
export async function matchingRecordIds(
  tx: Tx,
  ctx: TenantContext,
  typeKey: string,
  opts: RecordsListOpts & { ids: string[] }
): Promise<Set<string>> {
  const matching = await matchingRecords(tx, ctx, typeKey, opts)
  if (!matching) return new Set()
  const rows = await matching.base.select('records_entries.id').execute()
  return new Set(rows.map(r => r.id))
}

/**
 * `maxLimit` raises the page-size cap for server callers that load a whole
 * board in one read; request-driven callers keep the default cap.
 */
export async function listRecords(
  tx: Tx,
  ctx: TenantContext,
  typeKey: string,
  opts: RecordsListOpts = {},
  { maxLimit = MAX_LIMIT }: { maxLimit?: number } = {}
): Promise<RecordsListResult> {
  const limit = Math.min(Math.max(opts.limit ?? DEFAULT_LIMIT, 1), maxLimit)
  const offset = Math.max(opts.offset ?? 0, 0)
  const dir = opts.dir ?? 'desc'

  const matching = await matchingRecords(tx, ctx, typeKey, opts)
  if (!matching) return { items: [], total: 0 }
  const { base, defs, defsByKey, virtual } = matching

  const sortKey = opts.sort ?? 'updated_at'
  let query = base.selectAll()
  if (opts.orderFirst) query = query.orderBy(sql`${opts.orderFirst} asc nulls last`)
  const sortVirtual = virtual.get(sortKey)
  if (sortKey === 'updated_at' || sortKey === 'created_at') {
    query = query.orderBy(`records_entries.${sortKey}`, dir)
  } else if (sortKey === 'closed_at') {
    query = query.orderBy(dir === 'asc' ? sql`records_entries.closed_at asc nulls last` : sql`records_entries.closed_at desc nulls last`)
  } else if (sortKey === RECORDS_POSITION_KEY) {
    // The order set under each parent runs one way; unplaced records follow, oldest first.
    query = query.orderBy(sql`records_entries.position asc nulls last`).orderBy('records_entries.created_at', 'asc')
  } else if (sortVirtual) {
    if (!RECORDS_VIRTUAL_SCALAR_KINDS.has(sortVirtual.def.kind)) {
      throw createError({ statusCode: 400, statusMessage: `Cannot sort by field: ${sortKey}` })
    }
    query = query.orderBy(virtualScalarExpr(sortVirtual), dir)
  } else {
    const def = resolveFieldDef(defsByKey, sortKey)
    if (!def || (def.storage !== 'promoted' && def.storage !== 'jsonb')) {
      throw createError({ statusCode: 400, statusMessage: `Cannot sort by field: ${sortKey}` })
    }
    query = query.orderBy(scalarExpr(def), dir)
  }
  const rows = await query
    // Stable pagination regardless of ties in the sort key.
    .orderBy('records_entries.id', 'asc')
    .limit(limit)
    .offset(offset)
    .execute()

  // A page that isn't full ends the list, so only a full or empty later page takes a count.
  const ends = rows.length < limit && (rows.length > 0 || offset === 0)
  const total = ends
    ? offset + rows.length
    : Number((await base.select(eb => eb.fn.countAll().as('total')).executeTakeFirst())?.total ?? 0)

  // Summary hydration: one batched read of user references (the assignment
  // summary). Full field hydration is reserved for the detail path.
  const assigned = new Map<string, string[]>()
  const userRefKeys = defs.filter(d => d.storage === 'user_refs').map(d => d.key)
  if (rows.length > 0 && userRefKeys.length > 0) {
    const values = await readRecordsPeopleValues(tx, rows.map(r => r.id), userRefKeys)
    for (const [recordId, byField] of values) {
      const list: string[] = []
      for (const key of userRefKeys) {
        for (const value of byField.get(key) ?? []) if (!list.includes(value)) list.push(value)
      }
      assigned.set(recordId, list)
    }
  }

  const statusDefault = recordsStatusDefault(defs)
  return {
    items: rows.map(row => ({ ...row, status: row.status ?? statusDefault, assignedTo: assigned.get(row.id) ?? [] })),
    total
  }
}

/** Whether an app is on for the current org. */
export function recordsAppEnabled(tx: Tx, app: string): Promise<boolean> {
  return heldRecordsSetting(tx, `app-on:${app}`, () => isAppEnabledForCurrentOrg(tx, app))
}

// 404s for unknown and stale (orphan) type keys. Hidden types stay reachable
// by URL — hiding removes a type from navigation, not from its data. The app
// that owns the type (contacts → crm; the records app for types without one)
// gates its records the way a route's `appId` would: 410 while the app is off
// for the org, 403 when its access list names teams the caller is not on.
export async function requireRecordType(tx: Tx, typeKey: string, ctx: TenantContext): Promise<RecordTypeSetting> {
  const type = await getRecordType(tx, typeKey)
  if (!type || type.orphan) {
    throw createError({ statusCode: 404, statusMessage: `Unknown record type: ${typeKey}` })
  }
  const app = type.manifest?.app ?? 'records'
  if (!(await recordsAppEnabled(tx, app))) {
    throw createError({ statusCode: 410, statusMessage: `App "${app}" is not enabled for this organization.` })
  }
  const open = await heldRecordsSetting(tx, `app-open:${app}:${ctx.userId}`, () =>
    isAppOpenToUser(tx, { appId: app, orgId: ctx.orgId, userId: ctx.userId }))
  if (!open) {
    throw createError({ statusCode: 403, statusMessage: APP_TEAM_GATE_MESSAGE })
  }
  return type
}

/**
 * 403 unless the caller can read some record type whose app is open to them:
 * the gate for surfaces that serve every type, like the user directory.
 */
export async function requireAnyRecordTypeRead(tx: Tx, ctx: TenantContext): Promise<void> {
  for (const type of await getRecordTypes(tx)) {
    if (type.orphan) continue
    if (!(await resolveTypePermission(tx, ctx, type.key, 'read'))) continue
    try {
      await requireRecordType(tx, type.key, ctx)
      return
    } catch {
      continue
    }
  }
  throw createError({ statusCode: 403, statusMessage: 'Permission required: read access to a record type' })
}

/**
 * The ids among `ids` the caller may open: per record type, the type's read
 * permission, its app gate and the record-visibility rule.
 */
export async function visibleRecordIds(tx: Tx, ctx: TenantContext, ids: string[]): Promise<Set<string>> {
  const visible = new Set<string>()
  if (ids.length === 0) return visible
  const rows = await tx
    .selectFrom('records_entries')
    .select(['id', 'record_type'])
    .where('id', 'in', ids)
    .execute()
  const byType = new Map<string, string[]>()
  for (const row of rows) {
    const list = byType.get(row.record_type) ?? []
    list.push(row.id)
    byType.set(row.record_type, list)
  }
  for (const [typeKey, typeIds] of byType) {
    if (!(await resolveTypePermission(tx, ctx, typeKey, 'read'))) continue
    try {
      await requireRecordType(tx, typeKey, ctx)
    } catch {
      continue
    }
    if (await resolveTypePermission(tx, ctx, typeKey, 'view_all')) {
      for (const id of typeIds) visible.add(id)
      continue
    }
    const scope = await recordsVisibilityScope(tx, typeKey, ctx)
    const seen = await tx
      .selectFrom('records_entries')
      .select('id')
      .where('id', 'in', typeIds)
      .where(eb => visibilityPredicate(eb, ctx.userId, scope))
      .execute()
    for (const r of seen) visible.add(r.id)
  }
  return visible
}

/**
 * The values of a `typeKey` tags field on the records the caller can see, most
 * used first: what the field suggests as someone types. `q` keeps the values
 * containing it.
 */
export async function listRecordsTagValues(
  tx: Tx,
  ctx: TenantContext,
  typeKey: string,
  fieldKey: string,
  opts: { q?: string, limit?: number } = {}
): Promise<string[]> {
  const def = (await getRecordTypeFields(tx, typeKey)).find(d => d.key === fieldKey && !d.orphan)
  if (!def || def.kind !== 'tags') {
    throw createError({ statusCode: 400, statusMessage: `'${fieldKey}' is not a tags field` })
  }
  let records = tx.selectFrom('records_entries').select('records_entries.id').where('records_entries.record_type', '=', typeKey)
  if (!(await resolveTypePermission(tx, ctx, typeKey, 'view_all'))) {
    const scope = await recordsVisibilityScope(tx, typeKey, ctx)
    records = records.where(eb => visibilityPredicate(eb, ctx.userId, scope))
  }
  let qb = tx
    .selectFrom('records_field_entries')
    .select(eb => ['normalized_value', eb.fn.countAll<number>().as('uses')])
    .where('field_key', '=', fieldKey)
    .where('normalized_value', 'is not', null)
    .where('record_id', 'in', records)
  const q = opts.q?.trim()
  if (q) qb = qb.where('normalized_value', 'ilike', likePattern(q))
  const rows = await qb
    .groupBy('normalized_value')
    .orderBy('uses', 'desc')
    .orderBy('normalized_value', 'asc')
    .limit(Math.min(Math.max(opts.limit ?? 20, 1), 50))
    .execute()
  return rows.map(r => r.normalized_value!)
}

/** Id, type and name of those of `ids` the caller may open, latest change first. */
export async function recordsNamesOf(
  tx: Tx,
  ctx: TenantContext,
  ids: string[]
): Promise<Array<{ id: string, typeKey: string, name: string }>> {
  const visible = await visibleRecordIds(tx, ctx, ids)
  if (visible.size === 0) return []
  const rows = await tx
    .selectFrom('records_entries')
    .select(['id', 'record_type', 'name'])
    .where('id', 'in', [...visible])
    .orderBy('updated_at', 'desc')
    .execute()
  return rows.map(row => ({ id: row.id, typeKey: row.record_type, name: row.name }))
}

// The list visibility rule applied to a single record. 404 both for missing
// rows and for rows the caller may not see, so existence is never leaked.
export async function assertRecordVisible(
  tx: Tx,
  ctx: TenantContext,
  typeKey: string,
  recordId: string
): Promise<void> {
  if (!uuidSchema.safeParse(recordId).success) {
    throw createError({ statusCode: 404, statusMessage: 'Record not found.' })
  }
  let qb = tx
    .selectFrom('records_entries')
    .select('id')
    .where('id', '=', recordId)
    .where('record_type', '=', typeKey)
  if (!(await resolveTypePermission(tx, ctx, typeKey, 'view_all'))) {
    const scope = await recordsVisibilityScope(tx, typeKey, ctx)
    qb = qb.where(eb => visibilityPredicate(eb, ctx.userId, scope))
  }
  const row = await qb.executeTakeFirst()
  if (!row) {
    throw createError({ statusCode: 404, statusMessage: 'Record not found.' })
  }
}
