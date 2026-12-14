// Field kinds other layers register. A registered kind keeps one JSON value
// per record under the field's key in records_entries.data, like a number or
// a date. This part is what client and server share (label, icon, how values
// compare and read as text); the layer adds its value schema on the server
// (`registerRecordsFieldKindServer` in #records/server) and its components on
// the client (`registerRecordsFieldKindComponents` in #records).

import type { RecordsFilterExtraOp } from './filters'

/**
 * How a kind's values compare, sort and filter: the part of the value at
 * `path` (the whole value when omitted) read as text, a number or a date.
 * It also picks the filter operators the kind offers, the same ones a text,
 * number or date field has.
 */
export interface RecordsFieldKindCompare {
  path?: string[]
  as: 'text' | 'number' | 'date'
}

/**
 * How text search reads a kind's values: the part of the value at `path`
 * (the whole value when omitted) as text. `default` says whether its fields
 * are searched unless a manifest or an admin says otherwise.
 */
export interface RecordsFieldKindSearch {
  path?: string[]
  default?: boolean
}

export interface RecordsFieldKindDef {
  /** `<layer id>.<name>`, e.g. 'billing.money'. */
  key: string
  /** Shown in the schema builder's kind picker. */
  label: string
  icon: string
  /** Absent: the kind can't be sorted or compared, and filters only by empty / not empty. */
  compare?: RecordsFieldKindCompare
  /** The value as one line of text, wherever it shows as text (cells, cards, the timeline). */
  format: (value: unknown, settings: Record<string, unknown>) => string
  /** Absent: text search never matches the kind. */
  search?: RecordsFieldKindSearch
  /** Filter operators beyond the compare family's; the server part compiles them. */
  filterOps?: RecordsFilterExtraOp[]
  /** Whether the schema builder and records_add_field may add fields of this kind. */
  adminCreatable?: boolean
}

const KEY_RE = /^[a-z][a-z0-9-]*\.[a-z][a-z0-9_]*$/
const PATH_RE = /^[A-Za-z0-9_]+$/

const _kinds = new Map<string, RecordsFieldKindDef>()

export function registerRecordsFieldKind(def: RecordsFieldKindDef): void {
  if (!KEY_RE.test(def.key)) {
    throw new Error(`Field kind key '${def.key}' must be '<layer id>.<name>'`)
  }
  if (def.compare?.path?.some(p => !PATH_RE.test(p))) {
    throw new Error(`Field kind '${def.key}': compare path segments must be [A-Za-z0-9_]+`)
  }
  if (def.search?.path?.some(p => !PATH_RE.test(p))) {
    throw new Error(`Field kind '${def.key}': search path segments must be [A-Za-z0-9_]+`)
  }
  _kinds.set(def.key, def)
}

export function getRecordsFieldKind(kind: string): RecordsFieldKindDef | undefined {
  return _kinds.get(kind)
}

export function getRecordsFieldKinds(): RecordsFieldKindDef[] {
  return [..._kinds.values()]
}

/** Whether `kind` has the shape of a registered kind's key, registered here or not. */
export function isRecordsLayerFieldKind(kind: string): boolean {
  return KEY_RE.test(kind)
}

/** Why a field of a kind whose layer isn't loaded refuses writes, filters and sorts. */
export function recordsMissingKindMessage(field: { label: string, kind: string }): string {
  return `${field.label} is a '${field.kind}' field, and the layer that provides that kind isn't loaded`
}
