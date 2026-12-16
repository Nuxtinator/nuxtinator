// Org-level schema-builder mutations over the records definition tables.
//
// Everything here follows the code-owned-defaults contract enforced by the
// merged readers in ./definition-settings:
//   - records_types rows are EITHER admin-created types (`is_custom`) OR
//     override rows for code-declared types. Override rows never carry a
//     value equal to the code default — such values are stored as NULL, and a
//     row whose overrides are all empty is deleted outright.
//   - records_fields rows are EITHER admin-created custom fields (`kind`
//     set) OR override rows for manifest fields (`kind` NULL). Same
//     minimal-override rule applies; per-option overrides and admin-added
//     custom options live under config.options.
//
// Every mutation validates against the merged readers first (never against
// the raw tables), so uniqueness means "unique across code + DB". All reads
// and writes go through the caller's tenant transaction — org scoping is
// RLS, never explicit org_id handling (per-app tenancy migrations add the
// column; single mode has none).

import { sql } from 'kysely'
import type { Selectable, Transaction } from 'kysely'
import type { Database } from '#core/server/database/schema'
import type { TenantContext } from '#tenant/server'
import { RECORDS_RESERVED_TYPE_KEYS, getRecordsFieldKind, getRecordsFieldKinds, isRecordsLayerFieldKind, isRecordsTagsField, recordsKindCanSearch, recordsKindSearchedByDefault, storageOf } from '#records'
import type { RecordsCardConnectionDisplay, RecordsCardLayout, RecordsFieldDef, RecordsFieldKind, RecordsFieldOption } from '#records'
import {
  getRecordType,
  getRecordTypes,
  getRecordTypeFields,
  mergeOptions,
  recordsSearchableDefault,
  recordTypeCodeFields,
  type RecordTypeSetting,
  type RecordsFieldSetting
} from './definition-settings'
import { getRecordsFieldKindServer, getRecordsStorageDriver, getRegisteredRecordType, recordsFieldTakesPeopleRecords } from './records-registry'
import { dropHierarchyLinks, lockRecordsHierarchy } from './hierarchy'
import { RECORDS_POSITION_KEY } from './list-records'
import { RECORD_ACTIONS, type RecordAction, type RecordsTypeRoleGrants, type RecordsTypeTeamGrants } from './records-perms'

type Tx = Transaction<Database>
type RecordFieldRow = Selectable<Database['records_fields']>

// Slugs are immutable identities (rename = label change), so they get the
// strict form: lowercase start, 2–41 chars of [a-z0-9_].
export const RECORDS_SCHEMA_SLUG_RE = /^[a-z][a-z0-9_]{1,40}$/
// Option keys may start with a digit (the contacts manifest ships '18_25').
export const RECORDS_OPTION_KEY_RE = /^[a-z0-9][a-z0-9_-]{0,40}$/

// Field kinds admins may create: kinds whose storage resolves to jsonb or
// entries; connection, whose one definition input (the target type) is
// admin-suppliable — admin connections are forward-only, since reverse keys
// pair two code manifests, except a nesting connection or a two-way one,
// which are created as a pair; and communication_channel, whose channel type is
// admin-suppliable and whose storage driver handles the rest; attachments,
// whose files live in records_attachments; and user_select, a people field
// that hands the record to the people it names, like a task's assignees.
// Kinds whose storage has no registered driver are refused. Kinds other
// layers register join them when they're admin creatable.
export const RECORDS_ADMIN_FIELD_KINDS = [
  'text',
  'textarea',
  'rich_text',
  'number',
  'boolean',
  'date',
  'datetime',
  'key_select',
  'multi_select',
  'tags',
  'link',
  'attachments',
  'connection',
  'communication_channel',
  'user_select'
] as const
export type RecordsAdminFieldKind = typeof RECORDS_ADMIN_FIELD_KINDS[number]

/** The admin field kinds this host can actually store, registered ones included. */
export function availableAdminFieldKinds(): string[] {
  const builtin: string[] = RECORDS_ADMIN_FIELD_KINDS.filter((kind) => {
    const storage = storageOf({ kind })
    return storage !== 'channels' || !!getRecordsStorageDriver(storage)
  })
  const registered = getRecordsFieldKinds()
    .filter(k => k.adminCreatable && getRecordsFieldKindServer(k.key))
    .map(k => k.key)
  return [...builtin, ...registered]
}

// Files are uploaded onto a record that already exists, so a new record could
// never satisfy a required attachments field.
const FILES_NOT_REQUIRED = 'A files field can\'t be required'
const NO_PEOPLE_RECORDS = 'This people field can only name people on the team'
const SELF_SERVICE_PEOPLE_ONLY = 'Only fields holding several people can let people add themselves'

/** Kinds whose definition may carry an options vocabulary. */
const OPTION_KINDS = new Set<RecordsFieldKind>(['key_select', 'multi_select', 'tags'])

function bad(message: string): never {
  throw createError({ statusCode: 400, statusMessage: message })
}

function conflict(message: string): never {
  throw createError({ statusCode: 409, statusMessage: message })
}

function notFound(message: string): never {
  throw createError({ statusCode: 404, statusMessage: message })
}

// House style for jsonb binds: pre-stringify and route through ::text so
// postgres-js can't JSON-encode the value a second time.
function jsonb(value: unknown) {
  return sql<Record<string, unknown>>`${JSON.stringify(value)}::text::jsonb`
}

async function countRecordsOfType(tx: Tx, typeKey: string): Promise<number> {
  const row = await tx
    .selectFrom('records_entries')
    .select(eb => eb.fn.countAll().as('total'))
    .where('record_type', '=', typeKey)
    .executeTakeFirst()
  return Number(row?.total ?? 0)
}

// --- Record types ----------------------------------------------------------

export interface CreateRecordTypeInput {
  typeKey: string
  label: string
  labelSingular: string
  icon?: string
}

export async function createRecordType(
  tx: Tx,
  ctx: TenantContext,
  input: CreateRecordTypeInput
): Promise<RecordTypeSetting> {
  if (!RECORDS_SCHEMA_SLUG_RE.test(input.typeKey)) {
    bad('Type key must be a slug: [a-z][a-z0-9_]{1,40}')
  }
  if (RECORDS_RESERVED_TYPE_KEYS.includes(input.typeKey)) {
    bad(`Type key '${input.typeKey}' is reserved`)
  }
  const existing = await getRecordTypes(tx)
  if (existing.some(t => t.key === input.typeKey)) {
    conflict(`Record type '${input.typeKey}' already exists`)
  }
  // For admin-created types the *_override columns are the primary storage —
  // labels here are user content, not duplicated code defaults.
  await tx
    .insertInto('records_types')
    .values({
      type_key: input.typeKey,
      label_override: input.label,
      label_singular_override: input.labelSingular,
      icon_override: input.icon ?? null,
      is_custom: true,
      updated_by: ctx.userId,
      updated_at: sql`now()`
    })
    .execute()
  return (await getRecordType(tx, input.typeKey))!
}

export interface UpdateRecordTypePatch {
  /** undefined = untouched; null = revert to the code default (code types only). */
  label?: string | null
  labelSingular?: string | null
  icon?: string | null
  hidden?: boolean
  /** Section keys in display order; null clears the override. */
  sectionOrder?: string[] | null
  /**
   * Field key of the key_select that holds why a closed record was closed;
   * null reverts to the code default. Types with a status field only.
   */
  closedReasonField?: string | null
  /**
   * Field key of the date or datetime field holding when a record is due,
   * which lets records repeat; null reverts to the code default.
   */
  dueField?: string | null
  /** Whether shared boards grant visibility; null reverts to the code default. */
  boardsGrantVisibility?: boolean | null
  /** Default card layout boards and tables start from; null reverts to the code default. */
  card?: RecordsCardLayout | null
}

const CARD_CONNECTION_DISPLAYS = new Set<RecordsCardConnectionDisplay>(['names', 'count', 'progress'])

// The card layout's keys must name live fields of the type (or the record's
// own timestamps), connection displays only connection fields, the cover
// an attachments field, and the fields shown while empty must be card fields.
async function validateCardLayout(tx: Tx, typeKey: string, card: RecordsCardLayout): Promise<RecordsCardLayout> {
  const fields = (await getRecordTypeFields(tx, typeKey)).filter(f => !f.orphan)
  const byKey = new Map(fields.map(f => [f.key, f]))
  const intrinsic = new Set(['name', 'status', 'created_at', 'updated_at', 'closed_at'])
  if (card.fields.length > 20) bad('A card shows at most 20 fields')
  for (const key of card.fields) {
    if (!byKey.has(key) && !intrinsic.has(key)) bad(`Unknown card field: ${key}`)
  }
  const connections: Record<string, RecordsCardConnectionDisplay> = {}
  for (const [key, display] of Object.entries(card.connections ?? {})) {
    if (byKey.get(key)?.kind !== 'connection') bad(`${key} is not a connection field`)
    if (!CARD_CONNECTION_DISPLAYS.has(display)) bad(`Unknown connection display: ${display}`)
    connections[key] = display
  }
  if (card.cover !== undefined && byKey.get(card.cover)?.kind !== 'attachments') {
    bad(`${card.cover} is not an attachments field`)
  }
  for (const key of card.showEmpty ?? []) {
    if (!card.fields.includes(key)) bad(`"${key}" is not one of the card fields`)
  }
  const showEmpty = [...new Set(card.showEmpty ?? [])]
  return {
    fields: [...card.fields],
    ...(Object.keys(connections).length > 0 ? { connections } : {}),
    ...(card.cover ? { cover: card.cover } : {}),
    ...(showEmpty.length > 0 ? { showEmpty } : {})
  }
}

// The code-default section ordering a sectionOrder override is compared
// against: sections sorted by declared order, then key.
function defaultSectionOrder(sections: Record<string, { label: string, order?: number }>): string[] {
  return Object.entries(sections)
    .sort((a, b) => (a[1].order ?? 0) - (b[1].order ?? 0) || a[0].localeCompare(b[0]))
    .map(([key]) => key)
}

function sameOrder(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i])
}

export async function updateRecordType(
  tx: Tx,
  ctx: TenantContext,
  typeKey: string,
  patch: UpdateRecordTypePatch
): Promise<RecordTypeSetting> {
  const type = await getRecordType(tx, typeKey)
  // Orphan rows are stale leftovers — they can be deleted, not edited.
  if (!type || type.orphan) notFound(`Unknown record type: ${typeKey}`)

  const row = await tx
    .selectFrom('records_types')
    .selectAll()
    .where('type_key', '=', typeKey)
    .executeTakeFirst()

  const manifest = type.manifest
  const config: Record<string, unknown> = { ...(row?.config ?? {}) }

  // Desired column state, starting from what the row already stores.
  let label = row?.label_override ?? null
  let labelSingular = row?.label_singular_override ?? null
  let icon = row?.icon_override ?? null
  let hidden = row?.hidden ?? false

  if (manifest) {
    // Code type: store only actual overrides; a patched value equal to the
    // code default (or an explicit null) reverts to "no override".
    if (patch.label !== undefined) {
      label = patch.label === null || patch.label === manifest.label ? null : patch.label
    }
    if (patch.labelSingular !== undefined) {
      labelSingular = patch.labelSingular === null || patch.labelSingular === manifest.labelSingular
        ? null
        : patch.labelSingular
    }
    if (patch.icon !== undefined) {
      icon = patch.icon === null || patch.icon === (manifest.icon ?? null) ? null : patch.icon
    }
    if (patch.sectionOrder !== undefined) {
      if (patch.sectionOrder === null || patch.sectionOrder.length === 0) {
        delete config.sectionOrder
      } else {
        const declared = manifest.sections ?? {}
        for (const key of patch.sectionOrder) {
          if (!(key in declared)) bad(`Unknown section: ${key}`)
        }
        if (sameOrder(patch.sectionOrder, defaultSectionOrder(declared))) {
          delete config.sectionOrder
        } else {
          config.sectionOrder = patch.sectionOrder
        }
      }
    }
  } else {
    // Custom type: the row is the definition; labels are required content.
    if (patch.label !== undefined) {
      if (patch.label === null) bad('Custom record types require a label')
      label = patch.label
    }
    if (patch.labelSingular !== undefined) {
      if (patch.labelSingular === null) bad('Custom record types require a singular label')
      labelSingular = patch.labelSingular
    }
    if (patch.icon !== undefined) icon = patch.icon
    if (patch.sectionOrder !== undefined) {
      if (patch.sectionOrder === null || patch.sectionOrder.length === 0) {
        delete config.sectionOrder
      } else {
        config.sectionOrder = patch.sectionOrder
      }
    }
  }
  if (patch.hidden !== undefined) hidden = patch.hidden
  if (patch.closedReasonField !== undefined) {
    if (!type.statusField) bad('Only record types with a status field can have a closed reason')
    const fallback = manifest?.closedReasonField ?? null
    if (patch.closedReasonField === null || patch.closedReasonField === fallback) {
      delete config.closedReasonField
    } else {
      const fields = await getRecordTypeFields(tx, typeKey)
      const field = fields.find(f => f.key === patch.closedReasonField && !f.orphan)
      if (!field || field.kind !== 'key_select' || field.column) {
        bad(`${patch.closedReasonField} is not a single-choice field of ${typeKey}`)
      }
      config.closedReasonField = patch.closedReasonField
    }
  }
  if (patch.dueField !== undefined) {
    const fallback = manifest?.dueField ?? null
    if (patch.dueField === null || patch.dueField === fallback) {
      delete config.dueField
    } else {
      const fields = await getRecordTypeFields(tx, typeKey)
      const field = fields.find(f => f.key === patch.dueField && !f.orphan)
      if (!field || (field.kind !== 'date' && field.kind !== 'datetime')) {
        bad(`${patch.dueField} is not a date field of ${typeKey}`)
      }
      config.dueField = patch.dueField
    }
  }
  if (patch.boardsGrantVisibility !== undefined) {
    const fallback = manifest?.boardsGrantVisibility ?? true
    if (patch.boardsGrantVisibility === null || patch.boardsGrantVisibility === fallback) {
      delete config.boardsGrantVisibility
    } else {
      config.boardsGrantVisibility = patch.boardsGrantVisibility
    }
  }
  if (patch.card !== undefined) {
    if (patch.card === null) {
      delete config.card
    } else {
      const card = await validateCardLayout(tx, typeKey, patch.card)
      if (manifest?.card && JSON.stringify(card) === JSON.stringify(manifest.card)) delete config.card
      else config.card = card
    }
  }

  const hasOverrides = label !== null
    || labelSingular !== null
    || icon !== null
    || hidden !== false
    || Object.keys(config).length > 0

  if (manifest && !hasOverrides) {
    // Everything reverted to code defaults — the row would be a no-op, so it
    // goes away entirely rather than persisting default-equal values.
    if (row) {
      await tx.deleteFrom('records_types').where('id', '=', row.id).execute()
    }
  } else if (row) {
    await tx
      .updateTable('records_types')
      .set({
        label_override: label,
        label_singular_override: labelSingular,
        icon_override: icon,
        hidden,
        config: jsonb(config),
        updated_by: ctx.userId,
        updated_at: sql`now()`
      })
      .where('id', '=', row.id)
      .execute()
  } else {
    await tx
      .insertInto('records_types')
      .values({
        type_key: typeKey,
        label_override: label,
        label_singular_override: labelSingular,
        icon_override: icon,
        hidden,
        config: jsonb(config),
        is_custom: false,
        updated_by: ctx.userId,
        updated_at: sql`now()`
      })
      .execute()
  }

  return (await getRecordType(tx, typeKey))!
}

// Replaces a type's per-role action grants (config.roleGrants) with the
// given desired state. Only explicit true/false entries persist — an absent
// (role, action) pair means "inherit from the role's slugs" and is never
// written; role objects left empty after stripping are dropped, and the
// config key is deleted outright when no grants remain (so a code type whose
// row carries nothing else reverts to no row at all, per the code-owned
// defaults contract). Role keys are only shape-checked here — whether a role
// actually exists is the caller's concern.
export async function updateTypeRoleGrants(
  tx: Tx,
  ctx: TenantContext,
  typeKey: string,
  grants: RecordsTypeRoleGrants
): Promise<RecordTypeSetting> {
  const type = await getRecordType(tx, typeKey)
  if (!type || type.orphan) notFound(`Unknown record type: ${typeKey}`)

  const clean: RecordsTypeRoleGrants = {}
  for (const [role, actions] of Object.entries(grants)) {
    if (role.trim() === '') bad('Role keys must be non-empty strings')
    if (typeof actions !== 'object' || actions === null || Array.isArray(actions)) {
      bad(`Invalid grants for role '${role}'`)
    }
    const cleanActions: Partial<Record<RecordAction, boolean>> = {}
    for (const [action, value] of Object.entries(actions)) {
      if (!(RECORD_ACTIONS as readonly string[]).includes(action)) {
        bad(`Unknown action: ${action}`)
      }
      if (typeof value !== 'boolean') {
        bad(`Grants must be explicit true/false (role '${role}', action '${action}')`)
      }
      cleanActions[action as RecordAction] = value
    }
    if (Object.keys(cleanActions).length > 0) clean[role] = cleanActions
  }

  return await writeGrantsConfig(tx, ctx, type, 'roleGrants', clean)
}

// Stores one grants map under config[key] on the type's row, dropping the key
// when the map is empty and the row itself when a code type is left with no
// overrides at all.
async function writeGrantsConfig(
  tx: Tx,
  ctx: TenantContext,
  type: RecordTypeSetting,
  key: 'roleGrants' | 'teamGrants',
  value: Record<string, unknown>
): Promise<RecordTypeSetting> {
  const typeKey = type.key
  const row = await tx
    .selectFrom('records_types')
    .selectAll()
    .where('type_key', '=', typeKey)
    .executeTakeFirst()

  const config: Record<string, unknown> = { ...(row?.config ?? {}) }
  if (Object.keys(value).length > 0) config[key] = value
  else delete config[key]

  const hasOverrides = (row?.label_override ?? null) !== null
    || (row?.label_singular_override ?? null) !== null
    || (row?.icon_override ?? null) !== null
    || (row?.hidden ?? false) !== false
    || Object.keys(config).length > 0

  if (type.manifest && !hasOverrides) {
    // The row carried nothing but the grants that were just cleared.
    if (row) {
      await tx.deleteFrom('records_types').where('id', '=', row.id).execute()
    }
  } else if (row) {
    await tx
      .updateTable('records_types')
      .set({
        config: jsonb(config),
        updated_by: ctx.userId,
        updated_at: sql`now()`
      })
      .where('id', '=', row.id)
      .execute()
  } else {
    await tx
      .insertInto('records_types')
      .values({
        type_key: typeKey,
        config: jsonb(config),
        is_custom: false,
        updated_by: ctx.userId,
        updated_at: sql`now()`
      })
      .execute()
  }

  return (await getRecordType(tx, typeKey))!
}

// Replaces a type's per-team action grants (config.teamGrants). Teams only
// add access, so only allowed actions persist; a team left with none drops
// out. Group ids are shape-checked here — whether they name the scope's
// groups is the caller's concern.
export async function updateTypeTeamGrants(
  tx: Tx,
  ctx: TenantContext,
  typeKey: string,
  grants: Record<string, Partial<Record<string, boolean>>>
): Promise<RecordTypeSetting> {
  const type = await getRecordType(tx, typeKey)
  if (!type || type.orphan) notFound(`Unknown record type: ${typeKey}`)

  const clean: RecordsTypeTeamGrants = {}
  for (const [groupId, actions] of Object.entries(grants)) {
    if (!/^[0-9a-f-]{36}$/i.test(groupId)) bad(`Invalid team id: ${groupId}`)
    const allowed: Partial<Record<RecordAction, true>> = {}
    for (const [action, value] of Object.entries(actions)) {
      if (!(RECORD_ACTIONS as readonly string[]).includes(action)) bad(`Unknown action: ${action}`)
      if (value === true) allowed[action as RecordAction] = true
    }
    if (Object.keys(allowed).length > 0) clean[groupId] = allowed
  }
  return await writeGrantsConfig(tx, ctx, type, 'teamGrants', clean)
}

export async function deleteRecordType(
  tx: Tx,
  _ctx: TenantContext,
  typeKey: string
): Promise<void> {
  const type = await getRecordType(tx, typeKey)
  if (!type) notFound(`Unknown record type: ${typeKey}`)
  // Code-declared types can only be hidden or reverted, never deleted —
  // their existence is a code fact. Custom types and stale orphan rows are
  // DB-only and deletable.
  if (type.manifest) bad('Code-declared record types cannot be deleted')
  const total = await countRecordsOfType(tx, typeKey)
  if (total > 0) {
    conflict(`Cannot delete '${typeKey}': ${total} record${total === 1 ? '' : 's'} of this type exist`)
  }
  // No FK links records_fields to records_types (both are keyed by the
  // open type_key vocabulary), so the field rows cascade explicitly, and so
  // do the other halves of its nesting pairs and two-way mirrors on other
  // types. A two-way primary elsewhere whose mirror is on this type links
  // one way again.
  await tx
    .deleteFrom('records_fields')
    .where('kind', '=', 'connection')
    .where(sql<boolean>`config->>'target' = ${typeKey} AND (config ? 'hierarchy' OR config->>'pair' = 'mirror')`)
    .execute()
  await tx
    .updateTable('records_fields')
    .set({ config: sql<Record<string, unknown>>`config - 'pair' - 'reverseKey'` })
    .where('kind', '=', 'connection')
    .where(sql<boolean>`config->>'target' = ${typeKey} AND config->>'pair' = 'primary'`)
    .execute()
  await tx.deleteFrom('records_fields').where('type_key', '=', typeKey).execute()
  await tx.deleteFrom('records_types').where('type_key', '=', typeKey).execute()
}

// --- Fields ----------------------------------------------------------------

export interface CreateFieldInput {
  fieldKey: string
  /** A RECORDS_ADMIN_FIELD_KINDS kind, or an admin-creatable registered kind. */
  kind: string
  label: string
  icon?: string
  section?: string
  required?: boolean
  /** Whether text search matches the field; omitted means its kind's default. */
  searchable?: boolean
  options?: Record<string, RecordsFieldOption>
  /** communication_channel only: the merged channel-type key the field holds. */
  channelType?: string
  /** connection only: the record type the field links to. */
  target?: string
  /**
   * connection only: makes the link a hierarchy. 'children' puts the linked
   * records under this type's records, 'parent' puts this type's records
   * under the linked one. The other half of the pair is created on the target.
   */
  nesting?: 'parent' | 'children'
  /**
   * connection only, without nesting: makes the link two-way. A field with
   * this label (and this key, else one made from the label) is added to the
   * target type and shows the same links from the other side.
   */
  reverse?: RecordsReverseFieldInput
  /** A registered kind's extra definition inputs, checked by its server part. */
  settings?: Record<string, unknown>
  /** user_select only: the field can also name contacts. */
  peopleRecords?: boolean
  /** user_select only: people who can see a record add or remove themselves. */
  selfService?: boolean
}

export interface RecordsReverseFieldInput {
  label: string
  key?: string
}

// A key for the other half of a nesting pair that no field of the type uses.
function freeFieldKey(fields: RecordsFieldSetting[], base: string): string {
  const slug = RECORDS_SCHEMA_SLUG_RE.test(base) && base !== 'name' && base !== 'status' ? base.slice(0, 37) : 'linked'
  const taken = new Set(fields.map(f => f.key))
  if (!taken.has(slug)) return slug
  for (let n = 2; ; n++) {
    if (!taken.has(`${slug}_${n}`)) return `${slug}_${n}`
  }
}

// A nesting link is one row from the child keyed by the field naming its
// parent, read back from the parent's side by that key alone. So the key
// must belong to this pair only: no other type's connection may use it, and
// no rows may already carry it.
async function assertParentKeyFree(tx: Tx, childType: string, parentKey: string): Promise<void> {
  for (const type of await getRecordTypes(tx)) {
    if (type.key === childType || type.orphan) continue
    const clash = (await getRecordTypeFields(tx, type.key)).some(f => f.key === parentKey && f.kind === 'connection' && !f.orphan)
    if (clash) conflict(`The key '${parentKey}' is used by a connection on '${type.key}'; pick another key`)
  }
  const used = await tx.selectFrom('records_connections').select('id').where('field_key', '=', parentKey).executeTakeFirst()
  if (used) conflict(`Links keyed '${parentKey}' already exist; pick another key`)
}

// A two-way pair stores each link once, keyed by the primary, and its
// mirror finds them by that key alone. So the key must belong to the
// primary: no other type's connection may use it, and every link already
// keyed by it must run from the primary's type to the target.
async function assertPrimaryKeyFree(tx: Tx, typeKey: string, targetKey: string, key: string): Promise<void> {
  for (const type of await getRecordTypes(tx)) {
    if (type.key === typeKey || type.orphan) continue
    const clash = (await getRecordTypeFields(tx, type.key)).some(f => f.key === key && f.kind === 'connection' && !f.orphan)
    if (clash) conflict(`The key '${key}' is used by a connection on '${type.key}'; pick another key`)
  }
  const stray = await tx
    .selectFrom('records_connections as c')
    .innerJoin('records_entries as f', 'f.id', 'c.from_record_id')
    .innerJoin('records_entries as t', 't.id', 'c.to_record_id')
    .select('c.id')
    .where('c.field_key', '=', key)
    .where(eb => eb.or([eb('f.record_type', '<>', typeKey), eb('t.record_type', '<>', targetKey)]))
    .executeTakeFirst()
  if (stray) conflict(`Links keyed '${key}' already join other record types; pick another key`)
}

interface MirrorPlan {
  key: string
  label: string
  order: number
}

// Why `key` can't name a two-way mirror on `targetKey`, or null when it can.
// A mirror stores no links under its own key, so the key need only be a
// free slug on its type with no links left under it from that type's records,
// and, like any connection, not name a parent on another type.
async function mirrorKeyProblem(tx: Tx, targetKey: string, taken: Set<string>, key: string): Promise<string | null> {
  if (!RECORDS_SCHEMA_SLUG_RE.test(key)) return 'The reverse field\'s key must be a slug: [a-z][a-z0-9_]{1,40}'
  if (key === 'name' || key === 'status' || key === RECORDS_POSITION_KEY || key.startsWith('vf_')) return `'${key}' is a reserved field key`
  if (taken.has(key)) return `Field '${key}' already exists on '${targetKey}'`
  for (const other of await getRecordTypes(tx)) {
    if (other.key === targetKey || other.orphan) continue
    const clash = (await getRecordTypeFields(tx, other.key)).some(f => f.key === key && f.hierarchy === 'parent' && !f.orphan)
    if (clash) return `The key '${key}' names a parent on '${other.key}'`
  }
  const used = await tx
    .selectFrom('records_connections as c')
    .innerJoin('records_entries as f', 'f.id', 'c.from_record_id')
    .select('c.id')
    .where('c.field_key', '=', key)
    .where('f.record_type', '=', targetKey)
    .executeTakeFirst()
  if (used) return `Links keyed '${key}' already exist on '${targetKey}'`
  return null
}

// The mirror of a two-way pair whose primary, `primaryKey` on `typeKey`,
// links to `target`. `primaryPending` says the primary isn't stored yet, so
// on a pair within one type its key and order are still to be taken.
async function planMirror(
  tx: Tx,
  typeKey: string,
  primaryKey: string,
  primaryPending: boolean,
  target: RecordTypeSetting,
  reverse: RecordsReverseFieldInput
): Promise<MirrorPlan> {
  const label = reverse.label.trim()
  if (label.length === 0 || label.length > 80) bad('The reverse field needs a label of 1 to 80 characters')
  const sameType = target.key === typeKey
  const targetFields = await getRecordTypeFields(tx, target.key)
  const taken = new Set(targetFields.map(f => f.key))
  if (sameType) taken.add(primaryKey)
  const order = targetFields.reduce((max, f) => Math.max(max, f.order), 0) + (sameType && primaryPending ? 2 : 1)
  if (reverse.key !== undefined) {
    const problem = await mirrorKeyProblem(tx, target.key, taken, reverse.key)
    if (problem) conflict(problem)
    return { key: reverse.key, label, order }
  }
  const slug = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 37)
  const base = RECORDS_SCHEMA_SLUG_RE.test(slug) ? slug : typeKey.slice(0, 37)
  for (let n = 1; n < 100; n++) {
    const key = n === 1 ? base : `${base}_${n}`
    if (!await mirrorKeyProblem(tx, target.key, taken, key)) return { key, label, order }
  }
  conflict('No free key for the reverse field; pick one')
}

async function insertMirror(tx: Tx, ctx: TenantContext, targetKey: string, mirror: MirrorPlan, typeKey: string, primaryKey: string): Promise<void> {
  await tx
    .insertInto('records_fields')
    .values({
      type_key: targetKey,
      field_key: mirror.key,
      kind: 'connection',
      label_override: mirror.label,
      order_override: mirror.order,
      config: jsonb({ target: typeKey, pair: 'mirror', reverseKey: primaryKey }),
      updated_by: ctx.userId,
      updated_at: sql`now()`
    })
    .execute()
}

function validateOptionRecord(options: Record<string, RecordsFieldOption>): void {
  for (const [key, option] of Object.entries(options)) {
    if (!RECORDS_OPTION_KEY_RE.test(key)) bad(`Invalid option key: ${key}`)
    if (!option.label || option.label.trim().length === 0) bad(`Option '${key}' requires a label`)
    // Custom fields are never the status column, so no option means closed.
    if (option.closed) bad(`Only status options can count as closed`)
    delete option.revokesConsent
  }
}

// Sections on code types reference the manifest's code-owned section map;
// custom/orphan types have no declared sections, so their fields may carry
// any (bounded) section string and the set of sections emerges from usage.
function validateSection(type: RecordTypeSetting, section: string): void {
  if (type.manifest) {
    if (!(section in (type.manifest.sections ?? {}))) bad(`Unknown section: ${section}`)
  } else if (section.length > 60) {
    bad('Section keys are limited to 60 characters')
  }
}

export async function createField(
  tx: Tx,
  ctx: TenantContext,
  typeKey: string,
  input: CreateFieldInput
): Promise<RecordsFieldSetting> {
  const type = await getRecordType(tx, typeKey)
  if (!type || type.orphan) notFound(`Unknown record type: ${typeKey}`)
  if (!RECORDS_SCHEMA_SLUG_RE.test(input.fieldKey)) {
    bad('Field key must be a slug: [a-z][a-z0-9_]{1,40}')
  }
  // name/status are intrinsic record columns on every type (the list engine
  // always resolves them), and position is its order under a parent, so a
  // custom field can never claim those keys.
  if (input.fieldKey === 'name' || input.fieldKey === 'status' || input.fieldKey === RECORDS_POSITION_KEY) {
    bad(`'${input.fieldKey}' is a reserved field key`)
  }
  if (input.required && input.kind === 'attachments') bad(FILES_NOT_REQUIRED)
  if (input.peopleRecords && input.kind === 'user_select' && !recordsFieldTakesPeopleRecords(typeKey, input.fieldKey)) bad(NO_PEOPLE_RECORDS)
  if (input.selfService && input.kind !== 'user_select') bad(SELF_SERVICE_PEOPLE_ONLY)
  if (input.searchable !== undefined) assertSearchableKind(input.kind)
  // Views key their own fields `vf_…` and address them alongside the type's.
  if (input.fieldKey.startsWith('vf_')) {
    bad('Field keys starting with vf_ are reserved')
  }
  // Built-in kinds whose storage needs a driver are checked below, so the error can name the missing layer.
  const builtin = (RECORDS_ADMIN_FIELD_KINDS as readonly string[]).includes(input.kind)
  if (!builtin && !availableAdminFieldKinds().includes(input.kind)) {
    bad(`Unsupported field kind: ${input.kind}`)
  }
  const registered = isRecordsLayerFieldKind(input.kind)
  // An empty settings object is the same as none.
  if (input.settings !== undefined && Object.keys(input.settings).length > 0) {
    const validate = registered ? getRecordsFieldKindServer(input.kind)?.validateSettings : undefined
    if (!validate) bad(`'${input.kind}' fields do not take settings`)
    const problem = validate(input.settings)
    if (problem) bad(`${getRecordsFieldKind(input.kind)!.label} settings: ${problem}`)
  }
  // Belt and braces: the whitelist above already guarantees this, but the
  // storage contract (custom fields live in jsonb, entries, connection
  // edges, attachment rows, user refs, or a storage driver) is what actually
  // matters downstream.
  const storage = storageOf({ kind: input.kind as RecordsFieldKind })
  if (storage !== 'jsonb' && storage !== 'entries' && storage !== 'connections' && storage !== 'channels' && storage !== 'attachments' && storage !== 'user_refs') {
    bad(`Unsupported field kind: ${input.kind}`)
  }

  let target: RecordTypeSetting | null = null
  if (storage === 'connections') {
    if (!input.target) bad('connection fields require a target record type')
    target = await getRecordType(tx, input.target)
    if (!target || target.orphan) bad(`Unknown target record type: ${input.target}`)
  } else if (input.target !== undefined) {
    bad(`'${input.kind}' fields do not take a target`)
  }
  if (input.nesting && storage !== 'connections') bad(`'${input.kind}' fields do not nest records`)
  if (input.reverse && storage !== 'connections') bad(`'${input.kind}' fields do not link both ways`)
  if (input.reverse && input.nesting) bad('A nesting connection already shows on both types')

  // A channel field is unusable without its channel type — the widget and
  // the channel routes resolve normalization and dedupe through it. The key
  // must exist in the merged catalog (code-registered or admin-created) and
  // is stored in the field row's config.
  if (storage === 'channels') {
    const driver = getRecordsStorageDriver(storage)
    if (!driver) bad(`'${input.kind}' fields need a layer that stores them (crm)`)
    await driver.validateFieldDefinition?.(tx, { kind: input.kind as RecordsFieldKind, channelType: input.channelType })
  } else if (input.channelType !== undefined) {
    bad(`'${input.kind}' fields do not take a channel type`)
  }

  const fields = await getRecordTypeFields(tx, typeKey)
  if (fields.some(f => f.key === input.fieldKey)) {
    conflict(`Field '${input.fieldKey}' already exists on '${typeKey}'`)
  }

  // The other half of a nesting pair, on the target type: the children's
  // list on a parent type, or the parent's name on a child type.
  let pair: { key: string, label: string, order: number } | null = null
  if (input.nesting && target) {
    const sameType = target.key === typeKey
    const targetFields = sameType ? fields : await getRecordTypeFields(tx, target.key)
    const [childType, parentType] = input.nesting === 'parent' ? [typeKey, target.key] : [target.key, typeKey]
    const childFields = input.nesting === 'parent' ? fields : targetFields
    if (childFields.some(f => f.hierarchy === 'parent' && f.target === parentType && !f.orphan)) {
      conflict(`'${childType}' records already sit under '${parentType}' records`)
    }
    const base = input.nesting === 'parent' ? `${typeKey}s` : typeKey
    const key = freeFieldKey([...targetFields, ...(sameType ? [{ key: input.fieldKey } as RecordsFieldSetting] : [])], base)
    pair = {
      key,
      label: input.nesting === 'parent' ? type.label : type.labelSingular,
      order: targetFields.reduce((max, f) => Math.max(max, f.order), 0) + (sameType ? 2 : 1)
    }
    await assertParentKeyFree(tx, childType, input.nesting === 'parent' ? input.fieldKey : key)
  } else if (storage === 'connections') {
    // A plain connection can't take the key another type's parent field uses.
    for (const other of await getRecordTypes(tx)) {
      if (other.key === typeKey || other.orphan) continue
      const otherFields = await getRecordTypeFields(tx, other.key)
      const clash = otherFields.some(f => f.key === input.fieldKey && f.hierarchy === 'parent' && !f.orphan)
      if (clash) conflict(`The key '${input.fieldKey}' names a parent on '${other.key}'; pick another key`)
      if (otherFields.some(f => f.key === input.fieldKey && f.pair === 'primary' && !f.orphan)) {
        conflict(`The key '${input.fieldKey}' is used by a two-way connection on '${other.key}'; pick another key`)
      }
    }
  }

  // The other half of a two-way pair, on the target type.
  let mirror: MirrorPlan | null = null
  if (input.reverse && target) {
    await assertPrimaryKeyFree(tx, typeKey, target.key, input.fieldKey)
    mirror = await planMirror(tx, typeKey, input.fieldKey, true, target, input.reverse)
  }

  if (input.options) {
    if (!OPTION_KINDS.has(input.kind as RecordsFieldKind)) bad(`'${input.kind}' fields do not take options`)
    validateOptionRecord(input.options)
  }
  if (input.section !== undefined) validateSection(type, input.section)

  // New fields land after everything currently defined.
  const maxOrder = fields.reduce((max, f) => Math.max(max, f.order), 0)

  await tx
    .insertInto('records_fields')
    .values({
      type_key: typeKey,
      field_key: input.fieldKey,
      // `kind` set marks the row as an admin-created custom field (vs an
      // override row for a manifest field, where kind stays NULL).
      kind: input.kind,
      label_override: input.label,
      icon_override: input.icon ?? null,
      section_override: input.section ?? null,
      required_override: input.required ? true : null,
      searchable_override: input.searchable === undefined || input.searchable === recordsKindSearchedByDefault(input.kind)
        ? null
        : input.searchable,
      order_override: maxOrder + 1,
      config: jsonb({
        ...(input.options ? { options: input.options } : {}),
        // jsonb doesn't keep key order, so the options' order is stored apart.
        ...(input.options && Object.keys(input.options).length > 1
          ? { optionOrder: Object.keys(input.options) }
          : {}),
        ...(input.channelType ? { channelType: input.channelType } : {}),
        ...(input.target ? { target: input.target } : {}),
        ...(pair ? { hierarchy: input.nesting, reverseKey: pair.key } : {}),
        ...(mirror ? { pair: 'primary', reverseKey: mirror.key } : {}),
        ...(input.settings && Object.keys(input.settings).length > 0 ? { settings: input.settings } : {}),
        ...(input.peopleRecords && input.kind === 'user_select' ? { peopleRecords: true } : {}),
        ...(input.selfService && input.kind === 'user_select' ? { selfService: true } : {})
      }),
      updated_by: ctx.userId,
      updated_at: sql`now()`
    })
    .execute()

  if (pair && target) {
    await tx
      .insertInto('records_fields')
      .values({
        type_key: target.key,
        field_key: pair.key,
        kind: 'connection',
        label_override: pair.label,
        order_override: pair.order,
        config: jsonb({
          target: typeKey,
          hierarchy: input.nesting === 'parent' ? 'children' : 'parent',
          reverseKey: input.fieldKey
        }),
        updated_by: ctx.userId,
        updated_at: sql`now()`
      })
      .execute()
  }
  if (mirror && target) await insertMirror(tx, ctx, target.key, mirror, typeKey, input.fieldKey)

  const merged = await getRecordTypeFields(tx, typeKey)
  return merged.find(f => f.key === input.fieldKey)!
}

export interface UpdateFieldPatch {
  /** undefined = untouched; null = revert to the code default (manifest fields only). */
  label?: string | null
  /** undefined = untouched; null = revert to the code default / no icon. */
  icon?: string | null
  hidden?: boolean
  required?: boolean | null
  /** undefined = untouched; null = revert to the code default. */
  searchable?: boolean | null
  order?: number | null
  section?: string | null
  /**
   * Per-option desired state, keyed by option key. Each value is the option's
   * complete desired shape (props omitted fall back to the code default);
   * null removes the override / custom option entirely. For manifest fields
   * only the props that differ from the manifest option are persisted.
   */
  options?: Record<string, RecordsFieldOption | null>
  /**
   * Option keys in display order; options left out follow in their current
   * order. null reverts to the code order.
   */
  optionOrder?: string[] | null
  /**
   * A one-way custom connection only: makes it two-way, adding the field
   * that shows its links on the target type. The links it holds stay.
   */
  reverse?: RecordsReverseFieldInput
  /** People fields only: whether it can also name contacts. null reverts to the code default. */
  peopleRecords?: boolean | null
  /** Multi-person fields only: whether people add or remove themselves. null reverts to the code default. */
  selfService?: boolean | null
}

/** Props of `desired` that differ from the manifest option — the persisted override. */
function diffOption(desired: RecordsFieldOption, base: RecordsFieldOption): Partial<RecordsFieldOption> {
  const diff: Partial<RecordsFieldOption> = {}
  if (desired.label !== undefined && desired.label !== base.label) diff.label = desired.label
  if (desired.color !== undefined && desired.color !== base.color) diff.color = desired.color
  if (desired.description !== undefined && desired.description !== base.description) diff.description = desired.description
  if ((desired.deleted ?? false) !== (base.deleted ?? false)) diff.deleted = desired.deleted ?? false
  if (desired.closed !== undefined && desired.closed !== (base.closed ?? false)) diff.closed = desired.closed
  return diff
}

function applyManifestOptionPatch(
  def: RecordsFieldDef,
  config: Record<string, unknown>,
  patch: Record<string, RecordsFieldOption | null>
): void {
  const overrides = { ...((config.options as Record<string, Partial<RecordsFieldOption>> | undefined) ?? {}) }
  for (const [key, raw] of Object.entries(patch)) {
    if (!RECORDS_OPTION_KEY_RE.test(key)) bad(`Invalid option key: ${key}`)
    if (raw === null) {
      // Revert a manifest option to its code default / drop a custom option.
      delete overrides[key]
      continue
    }
    // Which reasons revoke consent is code-owned; admins can't set it.
    const { revokesConsent: _revokes, ...desired } = raw
    if (desired.closed && def.column !== 'status') bad(`Only status options can count as closed`)
    const base = def.options?.[key]
    if (base) {
      const diff = diffOption(desired, base)
      if (Object.keys(diff).length > 0) overrides[key] = diff
      else delete overrides[key]
    } else {
      // Admin-added custom option: the override row is its whole definition.
      if (!desired.label || desired.label.trim().length === 0) bad(`Option '${key}' requires a label`)
      overrides[key] = desired
    }
  }
  if (Object.keys(overrides).length > 0) config.options = overrides
  else delete config.options
}

// Search matches the name column on its own and can't read every kind.
function assertSearchableKind(kind: string, column?: 'name' | 'status'): void {
  if (column === 'name') bad('Search always matches the name')
  if (column || !recordsKindCanSearch(kind)) bad(`Search can't match '${kind}' fields`)
}

// Every status keeps a way to close a record and a way to reopen it.
function assertStatusOptions(options: Record<string, RecordsFieldOption>): void {
  const live = Object.values(options).filter(o => !o.deleted)
  if (!live.some(o => o.closed)) bad('A status needs at least one closed option')
  if (!live.some(o => !o.closed)) bad('A status needs at least one open option')
}

function applyCustomOptionPatch(
  config: Record<string, unknown>,
  patch: Record<string, RecordsFieldOption | null>
): void {
  const options = { ...((config.options as Record<string, RecordsFieldOption> | undefined) ?? {}) }
  for (const [key, raw] of Object.entries(patch)) {
    if (!RECORDS_OPTION_KEY_RE.test(key)) bad(`Invalid option key: ${key}`)
    if (raw === null) {
      delete options[key]
      continue
    }
    const { revokesConsent: _revokes, ...desired } = raw
    if (!desired.label || desired.label.trim().length === 0) bad(`Option '${key}' requires a label`)
    if (desired.closed) bad(`Only status options can count as closed`)
    options[key] = desired
  }
  if (Object.keys(options).length > 0) config.options = options
  else delete config.options
}

// Stores the full option order in config.optionOrder, or drops it when the
// order is the manifest's own (custom options always need a stored order,
// since jsonb doesn't keep key order).
function applyOptionOrder(
  base: Record<string, RecordsFieldOption> | undefined,
  config: Record<string, unknown>,
  order: string[] | null
): void {
  delete config.optionOrder
  if (order === null) return
  const current = Object.keys(mergeOptions(base, config) ?? {})
  const full = [...new Set(order.filter(key => current.includes(key)))]
  for (const key of current) if (!full.includes(key)) full.push(key)
  const codeOrder = Object.keys(base ?? {})
  const isCodeOrder = full.length === codeOrder.length && full.every((key, i) => key === codeOrder[i])
  if (full.length > 1 && !isCodeOrder) config.optionOrder = full
}

// The order to apply: the patch's, else the stored one (re-applied so it
// takes in options the patch added and drops removed ones).
function nextOptionOrder(config: Record<string, unknown>, patch: UpdateFieldPatch): string[] | null {
  if (patch.optionOrder !== undefined) return patch.optionOrder
  return Array.isArray(config.optionOrder) ? config.optionOrder as string[] : null
}

async function getFieldRow(tx: Tx, typeKey: string, fieldKey: string): Promise<RecordFieldRow | undefined> {
  return await tx
    .selectFrom('records_fields')
    .selectAll()
    .where('type_key', '=', typeKey)
    .where('field_key', '=', fieldKey)
    .executeTakeFirst()
}

export async function updateField(
  tx: Tx,
  ctx: TenantContext,
  typeKey: string,
  fieldKey: string,
  patch: UpdateFieldPatch
): Promise<RecordsFieldSetting> {
  const type = await getRecordType(tx, typeKey)
  if (!type || type.orphan) notFound(`Unknown record type: ${typeKey}`)
  const fields = await getRecordTypeFields(tx, typeKey)
  const field = fields.find(f => f.key === fieldKey)
  if (!field) notFound(`Unknown field: ${fieldKey}`)

  if (patch.section !== undefined && patch.section !== null) {
    validateSection(type, patch.section)
  }
  if (patch.required === true && field.kind === 'attachments') bad(FILES_NOT_REQUIRED)
  if (typeof patch.searchable === 'boolean') assertSearchableKind(field.kind, field.column)
  if (patch.peopleRecords !== undefined && field.kind !== 'user_select') bad('Only people fields can name contacts')
  if (patch.peopleRecords === true && !recordsFieldTakesPeopleRecords(typeKey, fieldKey)) bad(NO_PEOPLE_RECORDS)
  if (patch.selfService !== undefined && (field.kind !== 'user_select' || !field.multiple)) bad(SELF_SERVICE_PEOPLE_ONLY)

  let mirror: MirrorPlan | null = null
  if (patch.reverse !== undefined) {
    if (!field.custom || field.kind !== 'connection' || !field.target) {
      bad('Only connection fields made in the schema builder can link both ways')
    }
    if (field.hierarchy || field.pair) conflict(`'${fieldKey}' already shows on the linked type`)
    const target = await getRecordType(tx, field.target)
    if (!target || target.orphan) bad(`Unknown target record type: ${field.target}`)
    await assertPrimaryKeyFree(tx, typeKey, target.key, fieldKey)
    mirror = await planMirror(tx, typeKey, fieldKey, false, target, patch.reverse)
  }

  const row = await getFieldRow(tx, typeKey, fieldKey)
  // Intrinsic fields (a manifest-less type's name, the default status) carry
  // code-owned semantics too — they take the same minimal-override treatment
  // as a manifest field.
  const def = recordTypeCodeFields(getRegisteredRecordType(typeKey))[fieldKey]

  if (def) {
    // Manifest field — persist only actual overrides.
    const config: Record<string, unknown> = { ...(row?.config ?? {}) }
    let label = row?.label_override ?? null
    let icon = row?.icon_override ?? null
    let required = row?.required_override ?? null
    let searchable = row?.searchable_override ?? null
    let order = row?.order_override ?? null
    let section = row?.section_override ?? null
    let hidden = row ? row.hidden : (def.hidden ?? false)

    if (patch.label !== undefined) {
      label = patch.label === null || patch.label === def.label ? null : patch.label
    }
    if (patch.icon !== undefined) {
      icon = patch.icon === null || patch.icon === (def.icon ?? null) ? null : patch.icon
    }
    if (patch.required !== undefined) {
      required = patch.required === null || patch.required === (def.required ?? false)
        ? null
        : patch.required
    }
    if (patch.searchable !== undefined) {
      searchable = patch.searchable === null || patch.searchable === recordsSearchableDefault(def)
        ? null
        : patch.searchable
    }
    if (patch.order !== undefined) {
      order = patch.order === null || patch.order === (def.order ?? 0) ? null : patch.order
    }
    if (patch.section !== undefined) {
      section = patch.section === null || patch.section === (def.section ?? null)
        ? null
        : patch.section
    }
    if (patch.hidden !== undefined) {
      if (def.column === 'status' && patch.hidden) bad('The status field is always shown')
      if (isRecordsTagsField({ key: fieldKey, kind: def.kind }) && patch.hidden) bad('The tags field is always shown')
      hidden = patch.hidden
    }
    if (patch.options !== undefined) {
      if (!OPTION_KINDS.has(def.kind)) bad(`'${def.kind}' fields do not take options`)
      applyManifestOptionPatch(def, config, patch.options)
      if (def.column === 'status') assertStatusOptions(mergeOptions(def.options, config) ?? {})
    }
    if (patch.options !== undefined || patch.optionOrder !== undefined) {
      if (!OPTION_KINDS.has(def.kind)) bad(`'${def.kind}' fields do not take options`)
      applyOptionOrder(def.options, config, nextOptionOrder(config, patch))
    }
    if (patch.peopleRecords !== undefined) {
      if (patch.peopleRecords === null || patch.peopleRecords === (def.peopleRecords ?? false)) delete config.peopleRecords
      else config.peopleRecords = patch.peopleRecords
    }
    if (patch.selfService !== undefined) {
      if (patch.selfService === null || patch.selfService === (def.selfService ?? false)) delete config.selfService
      else config.selfService = patch.selfService
    }

    const hasOverrides = label !== null
      || icon !== null
      || required !== null
      || searchable !== null
      || order !== null
      || section !== null
      || hidden !== (def.hidden ?? false)
      || Object.keys(config).length > 0

    if (!hasOverrides) {
      if (row) {
        await tx.deleteFrom('records_fields').where('id', '=', row.id).execute()
      }
    } else if (row) {
      await tx
        .updateTable('records_fields')
        .set({
          label_override: label,
          icon_override: icon,
          required_override: required,
          searchable_override: searchable,
          order_override: order,
          section_override: section,
          hidden,
          config: jsonb(config),
          updated_by: ctx.userId,
          updated_at: sql`now()`
        })
        .where('id', '=', row.id)
        .execute()
    } else {
      await tx
        .insertInto('records_fields')
        .values({
          type_key: typeKey,
          field_key: fieldKey,
          kind: null,
          label_override: label,
          icon_override: icon,
          required_override: required,
          searchable_override: searchable,
          order_override: order,
          section_override: section,
          hidden,
          config: jsonb(config),
          updated_by: ctx.userId,
          updated_at: sql`now()`
        })
        .execute()
    }
  } else {
    // Custom (kind set) or stale orphan row — the row is the definition, so
    // values are stored directly. A row is guaranteed here: a merged field
    // without a manifest def can only have come from one.
    const r = row!
    const config: Record<string, unknown> = { ...r.config }
    let label = r.label_override
    let icon = r.icon_override
    let required = r.required_override
    let searchable = r.searchable_override
    let order = r.order_override
    let section = r.section_override
    let hidden = r.hidden

    if (patch.label !== undefined) {
      if (patch.label === null) bad('Custom fields require a label')
      label = patch.label
    }
    if (patch.icon !== undefined) icon = patch.icon
    if (patch.required !== undefined) required = patch.required
    if (patch.searchable !== undefined) {
      searchable = patch.searchable === null || patch.searchable === recordsKindSearchedByDefault(field.kind)
        ? null
        : patch.searchable
    }
    if (patch.order !== undefined) order = patch.order
    if (patch.section !== undefined) section = patch.section
    if (patch.hidden !== undefined) hidden = patch.hidden
    if (patch.options !== undefined) {
      if (!field.custom || !OPTION_KINDS.has(field.kind)) {
        bad(`'${field.kind}' fields do not take options`)
      }
      applyCustomOptionPatch(config, patch.options)
    }
    if (patch.options !== undefined || patch.optionOrder !== undefined) {
      if (!field.custom || !OPTION_KINDS.has(field.kind)) {
        bad(`'${field.kind}' fields do not take options`)
      }
      applyOptionOrder(undefined, config, nextOptionOrder(config, patch))
    }
    if (mirror) {
      config.pair = 'primary'
      config.reverseKey = mirror.key
    }
    if (patch.peopleRecords !== undefined) {
      if (patch.peopleRecords) config.peopleRecords = true
      else delete config.peopleRecords
    }
    if (patch.selfService !== undefined) {
      if (patch.selfService) config.selfService = true
      else delete config.selfService
    }

    await tx
      .updateTable('records_fields')
      .set({
        label_override: label,
        icon_override: icon,
        required_override: required,
        searchable_override: searchable,
        order_override: order,
        section_override: section,
        hidden,
        config: jsonb(config),
        updated_by: ctx.userId,
        updated_at: sql`now()`
      })
      .where('id', '=', r.id)
      .execute()
    if (mirror) await insertMirror(tx, ctx, field.target!, mirror, typeKey, fieldKey)
  }

  const merged = await getRecordTypeFields(tx, typeKey)
  return merged.find(f => f.key === fieldKey)!
}

export async function deleteField(
  tx: Tx,
  ctx: TenantContext,
  typeKey: string,
  fieldKey: string
): Promise<void> {
  const type = await getRecordType(tx, typeKey)
  if (!type || type.orphan) notFound(`Unknown record type: ${typeKey}`)
  const fields = await getRecordTypeFields(tx, typeKey)
  const field = fields.find(f => f.key === fieldKey)
  if (!field) notFound(`Unknown field: ${fieldKey}`)

  const row = await getFieldRow(tx, typeKey, fieldKey)

  if (field.custom || field.orphan) {
    // Either half of a nesting pair takes the other half and the links with
    // it: records that sat under a parent through it become roots.
    if (field.custom && field.hierarchy && field.reverseKey && field.target) {
      await lockRecordsHierarchy(tx, ctx)
      await dropHierarchyLinks(tx, field.hierarchy === 'parent' ? field.key : field.reverseKey)
      await tx
        .deleteFrom('records_fields')
        .where('type_key', '=', field.target)
        .where('field_key', '=', field.reverseKey)
        .where('kind', '=', 'connection')
        .execute()
    }
    // A two-way primary takes its mirror with it. A mirror leaves the primary
    // and the links it holds, shown on the primary's type only.
    if (field.custom && field.pair && field.reverseKey && field.target) {
      if (field.pair === 'primary') {
        await tx
          .deleteFrom('records_fields')
          .where('type_key', '=', field.target)
          .where('field_key', '=', field.reverseKey)
          .where('kind', '=', 'connection')
          .execute()
      } else {
        await tx
          .updateTable('records_fields')
          .set({ config: sql<Record<string, unknown>>`config - 'pair' - 'reverseKey'` })
          .where('type_key', '=', field.target)
          .where('field_key', '=', field.reverseKey)
          .where('kind', '=', 'connection')
          .execute()
      }
    }
    // Custom/stale field: the row is the definition. Stored values in
    // data/entries become orphans, which the readers tolerate.
    await tx.deleteFrom('records_fields').where('id', '=', row!.id).execute()
    return
  }
  // Manifest field: the field itself is a code fact — "delete" clears its
  // override row, restoring the code defaults.
  if (!row) bad(`Field '${fieldKey}' has no overrides to clear`)
  await tx.deleteFrom('records_fields').where('id', '=', row.id).execute()
}
