// People fields naming people records (contacts) beside users. A field's
// value lists user ids and `record:<id>` refs (see RECORDS_PERSON_REF_PREFIX),
// stored in records_user_refs and records_person_refs. People records come
// from the type another layer registers (registerRecordsPeopleType) and show
// only while that type's app is on for the org; their rows are kept while it
// is off.

import type { Transaction } from 'kysely'
import type { Database } from '#core/server/database/schema'
import { isAppEnabledForCurrentOrg, type TenantContext } from '#tenant/server'
import { recordsPersonRef } from '#records'
import { getRecordType, getRecordTypeFields, recordsStatusDefault } from './definition-settings'
import { closingRulesOf, isClosedStatus } from './closing'
import { recordsDueField } from './due-date'
import { getRecordsPeopleType } from './records-registry'
import { requireRecordType, recordsVisibilityScope, visibilityPredicate, visibleRecordIds } from './list-records'
import { resolveTypePermission } from './type-permissions'

type Tx = Transaction<Database>

/** Someone a people field can name: a user, or a people record (`kind: 'record'`, id `record:<id>`). */
export interface RecordsPerson {
  id: string
  name: string
  email: string
  avatarUrl: string | null
  kind: 'user' | 'record'
  /** Whether the caller can open the people record's page. */
  canOpen: boolean
}

/** The people type's key while it is registered and its app is on for the org, else null. */
export async function recordsPeopleTypeKey(tx: Tx): Promise<string | null> {
  const key = getRecordsPeopleType()
  if (!key) return null
  const type = await getRecordType(tx, key)
  if (!type || type.orphan) return null
  if (!(await isAppEnabledForCurrentOrg(tx, type.manifest?.app ?? 'records'))) return null
  return key
}

/**
 * The people fields' values of the given records, users and people records
 * together in the order they were added: record id → field key → values.
 * People records are left out while the people type isn't available.
 */
export async function readRecordsPeopleValues(
  tx: Tx,
  recordIds: string[],
  fieldKeys: string[]
): Promise<Map<string, Map<string, string[]>>> {
  const out = new Map<string, Map<string, string[]>>()
  if (recordIds.length === 0 || fieldKeys.length === 0) return out
  const users = await tx
    .selectFrom('records_user_refs')
    .select(['record_id', 'field_key', 'user_id as id', 'created_at'])
    .where('record_id', 'in', recordIds)
    .where('field_key', 'in', fieldKeys)
    .orderBy('created_at', 'asc')
    .execute()
  let people = await tx
    .selectFrom('records_person_refs')
    .select(['record_id', 'field_key', 'person_id as id', 'created_at'])
    .where('record_id', 'in', recordIds)
    .where('field_key', 'in', fieldKeys)
    .orderBy('created_at', 'asc')
    .execute()
  if (people.length > 0 && !(await recordsPeopleTypeKey(tx))) people = []
  const rows = [
    ...users.map(r => ({ ...r, value: r.id })),
    ...people.map(r => ({ ...r, value: recordsPersonRef(r.id) }))
  ].sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime())
  for (const row of rows) {
    let byField = out.get(row.record_id)
    if (!byField) {
      byField = new Map()
      out.set(row.record_id, byField)
    }
    const list = byField.get(row.field_key) ?? []
    if (!list.includes(row.value)) list.push(row.value)
    byField.set(row.field_key, list)
  }
  return out
}

/**
 * Names the given people records for the caller: the ones they can open,
 * with a link, and the ones a people field of a record they can open names,
 * without one. Others are left out.
 */
export async function recordsPeopleRecordsNamed(
  tx: Tx,
  ctx: TenantContext,
  personIds: string[]
): Promise<RecordsPerson[]> {
  const typeKey = await recordsPeopleTypeKey(tx)
  if (!typeKey || personIds.length === 0) return []
  const rows = await tx
    .selectFrom('records_entries')
    .select(['id', 'name'])
    .where('id', 'in', personIds)
    .where('record_type', '=', typeKey)
    .execute()
  if (rows.length === 0) return []
  const ids = rows.map(r => r.id)
  const open = await visibleRecordIds(tx, ctx, ids)
  const unseen = ids.filter(id => !open.has(id))
  const named = new Set<string>()
  if (unseen.length > 0) {
    const refs = await tx
      .selectFrom('records_person_refs')
      .select(['record_id', 'person_id'])
      .where('person_id', 'in', unseen)
      .execute()
    const seen = await visibleRecordIds(tx, ctx, [...new Set(refs.map(r => r.record_id))])
    for (const ref of refs) if (seen.has(ref.record_id)) named.add(ref.person_id)
  }
  const out: RecordsPerson[] = []
  for (const row of rows) {
    if (!open.has(row.id) && !named.has(row.id)) continue
    out.push({
      id: recordsPersonRef(row.id),
      name: row.name,
      email: '',
      avatarUrl: null,
      kind: 'record',
      canOpen: open.has(row.id)
    })
  }
  return out
}

/**
 * Open people records the caller can see whose name matches `q`, by name.
 * People records linked to a user account are left out: that person is
 * picked as the user.
 */
export async function searchRecordsPeople(
  tx: Tx,
  ctx: TenantContext,
  q: string,
  limit: number
): Promise<RecordsPerson[]> {
  const typeKey = await recordsPeopleTypeKey(tx)
  if (!typeKey || !q) return []
  if (!(await resolveTypePermission(tx, ctx, typeKey, 'read'))) return []
  try {
    await requireRecordType(tx, typeKey, ctx)
  } catch {
    return []
  }
  let qb = tx
    .selectFrom('records_entries')
    .select(['id', 'name'])
    .where('record_type', '=', typeKey)
    .where('user_id', 'is', null)
    .where('closed_at', 'is', null)
    .where(eb => eb(eb.fn('lower', ['name']), 'like', `%${q.toLowerCase().replace(/[\\%_]/g, c => `\\${c}`)}%`))
  if (!(await resolveTypePermission(tx, ctx, typeKey, 'view_all'))) {
    const scope = await recordsVisibilityScope(tx, typeKey, ctx)
    qb = qb.where(eb => visibilityPredicate(eb, ctx.userId, scope))
  }
  const rows = await qb.orderBy('name', 'asc').limit(limit).execute()
  const out: RecordsPerson[] = []
  return rows.map(row => ({
    id: recordsPersonRef(row.id),
    name: row.name,
    email: '',
    avatarUrl: null,
    kind: 'record' as const,
    canOpen: true
  }))
}

/**
 * 400 unless every people record a write newly names exists, is of the
 * people type and is one the caller can see, and the field takes them.
 * Ones the record (or the record it copies) already names are left alone.
 */
export async function assertRecordsPersonRefs(
  tx: Tx,
  ctx: TenantContext,
  def: { key: string, label: string, peopleRecords?: boolean },
  personIds: string[],
  heldBy: string[]
): Promise<void> {
  if (personIds.length === 0) return
  const held = heldBy.length === 0
    ? new Set<string>()
    : new Set((await tx
        .selectFrom('records_person_refs')
        .select('person_id')
        .where('record_id', 'in', heldBy)
        .where('field_key', '=', def.key)
        .execute()).map(r => r.person_id))
  const fresh = [...new Set(personIds)].filter(id => !held.has(id))
  if (fresh.length === 0) return
  const typeKey = await recordsPeopleTypeKey(tx)
  if (!typeKey || !def.peopleRecords) {
    throw createError({ statusCode: 400, statusMessage: `${def.key}: ${def.label} can only name people on the team` })
  }
  const rows = await tx
    .selectFrom('records_entries')
    .select('id')
    .where('id', 'in', fresh)
    .where('record_type', '=', typeKey)
    .execute()
  const visible = await visibleRecordIds(tx, ctx, rows.map(r => r.id))
  const unseen = fresh.find(id => !visible.has(id))
  if (unseen) {
    throw createError({ statusCode: 400, statusMessage: `${def.key}: no ${typeKey} record with id ${unseen}` })
  }
}

/** One record a people record is named on, as the people record's page lists it. */
export interface RecordsPersonAssignment {
  id: string
  typeKey: string
  typeLabel: string
  name: string
  status: { key: string, label: string, color: string | null } | null
  closed: boolean
  /** The record's due date, when its type has one. */
  due: string | null
}

/**
 * The records the caller can see that name `personId` in a people field,
 * open ones first, each group newest first. 404 unless the caller can see
 * the people record.
 */
export async function listRecordsPersonAssignments(
  tx: Tx,
  ctx: TenantContext,
  personId: string
): Promise<RecordsPersonAssignment[]> {
  const typeKey = await recordsPeopleTypeKey(tx)
  if (!typeKey) return []
  const visiblePerson = await visibleRecordIds(tx, ctx, [personId])
  if (!visiblePerson.has(personId)) {
    throw createError({ statusCode: 404, statusMessage: 'Record not found.' })
  }
  const refs = await tx
    .selectFrom('records_person_refs')
    .select('record_id')
    .where('person_id', '=', personId)
    .execute()
  const visible = await visibleRecordIds(tx, ctx, [...new Set(refs.map(r => r.record_id))])
  if (visible.size === 0) return []
  const rows = await tx
    .selectFrom('records_entries')
    .select(['id', 'record_type', 'name', 'status', 'closed_at', 'data', 'updated_at'])
    .where('id', 'in', [...visible])
    .orderBy('updated_at', 'desc')
    .execute()
  const out: RecordsPersonAssignment[] = []
  const typeInfo = new Map<string, Awaited<ReturnType<typeof loadType>>>()
  async function loadType(key: string) {
    const type = await getRecordType(tx, key)
    if (!type) return null
    const defs = (await getRecordTypeFields(tx, key)).filter(d => !d.orphan)
    return {
      type,
      rules: closingRulesOf(type, defs),
      statusDef: defs.find(d => d.column === 'status'),
      due: recordsDueField(defs),
      statusDefault: recordsStatusDefault(defs)
    }
  }
  for (const row of rows) {
    if (!typeInfo.has(row.record_type)) typeInfo.set(row.record_type, await loadType(row.record_type))
    const info = typeInfo.get(row.record_type)
    if (!info) continue
    const statusKey = row.status ?? info.statusDefault ?? null
    const option = statusKey ? info.statusDef?.options?.[statusKey] : undefined
    const dueValue = info.due ? (row.data as Record<string, unknown>)[info.due.key] : null
    out.push({
      id: row.id,
      typeKey: row.record_type,
      typeLabel: info.type.labelSingular,
      name: row.name,
      status: statusKey ? { key: statusKey, label: option?.label ?? statusKey, color: option?.color ?? null } : null,
      closed: isClosedStatus(info.rules, statusKey),
      due: typeof dueValue === 'string' ? dueValue : null
    })
  }
  return [...out.filter(a => !a.closed), ...out.filter(a => a.closed)]
}
