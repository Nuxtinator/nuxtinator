// MCP tools for records. Registered by modules/records-mcp.ts only when the
// MCP layer is loaded.
//
// Scopes: reads use `records.read`, writes use `records.write`, schema
// changes `records.schema.manage`. Those only say what a connected app may
// do; which records it can touch is the same per-type answer the HTTP routes
// give (type grants, record visibility, edit shares). Every tool takes an
// optional `org` slug and runs inside `withOrgPermission`, which signs the
// bearer in, picks and checks the org, and builds the tenant context the
// records kernel takes (perms narrowed to the token, `clientId` set, so
// timeline rows read "via <client>").
//
// Writes return the before/after value of every field they changed. There is
// no delete tool; records are closed instead. Address and consent tools live
// with the layer that stores addresses (crm).
import { z } from 'zod'
import { createError } from 'h3'
import { sql } from 'kysely'
import type { Transaction } from 'kysely'
import { defineMcpTool, mcpError, type McpToolContext } from '#mcp-layer'
import { withOrgPermission, type TenantContext } from '#tenant/server'
import type { Database } from '#core/server/database/schema'
import type { Permission } from '#core/app/utils/permissions'
import {
  activityValue,
  addComment,
  applyFieldPatch,
  assertRecordVisible,
  availableAdminFieldKinds,
  beginDraftImageUpload,
  beginRecordAttachmentUpload,
  canUpdateRecord,
  closingRulesOf,
  completeDraftImageUpload,
  completeRecordAttachmentUpload,
  createField,
  createRecordType,
  deleteComment,
  getCommentRecord,
  getRecord,
  getRecordType,
  getRecordTypeFields,
  getRecordTypes,
  hydrateRecords,
  isClosedStatus,
  listActivity,
  listComments,
  listRecords,
  recordRecordsActivity,
  recordsAccessGrantingKeys,
  requireRecordPatch,
  requireRecordType,
  requireRecordUpdate,
  requireTypePermission,
  resolveTypeCapabilities,
  getRecordsFieldKindServer,
  recordsExtraFilterOps,
  resolveTypePermission,
  runRecordsPatchGuards,
  updateComment,
  updateField,
  updateRecordType,
  recordsPeopleRecordsNamed,
  recordsPeopleTypeKey,
  RECORDS_ATTACHMENT_MAX_MB,
  RECORDS_OPTION_KEY_RE,
  RECORDS_SHARE_CONFIRMATION,
  RECORDS_SCHEMA_SLUG_RE,
  type RecordsFieldSetting,
  type RecordsHydratedRecord,
  type RecordTypeSetting
} from '#records/server'
import { getRecordsFieldKind, isRecordsLayerFieldKind, isRecordsPersonRef, recordsPersonRefId } from '#records'
import type { RecordsConnectedRecord, RecordsFieldOption } from '#records'
import { getSiteUrl } from '#core/server/utils/site-url'

type Tx = Transaction<Database>

// ─── Shared helpers ─────────────────────────────────────────────────────────

const orgInput = z.string().min(1).max(64).optional()
  .describe('Org slug to operate in. Defaults to the X-Active-Org header sent by the client.')

const typeInput = z.string().min(1).max(41)
  .describe('Record type key, e.g. "task" or "contacts" (see records_list_types).')

const idInput = z.string().uuid().describe('Record id, from records_search.')

const fieldsInput = z.record(z.string(), z.unknown())
  .describe('Field values keyed by field key (see records_list_types). Single-value fields take a value (null clears). Multi-value fields (including email/phone) take an array, which replaces every current value, or { "values": [{ "value": "…" }, { "value": "…", "delete": true }] } to add or remove values and keep the rest. An attachments field takes ids of files already on it, to reorder or remove them; add files with records_begin_attachment_upload.')

function run<T>(
  ctx: McpToolContext,
  org: string | undefined,
  perm: Permission,
  fn: (tx: Tx, tenant: TenantContext) => Promise<T>
): Promise<T> {
  return withOrgPermission(ctx.event, { appId: 'records', org }, perm, fn)
}

function text(message: string, structured: Record<string, unknown>) {
  return { content: [{ type: 'text' as const, text: message }], structuredContent: structured }
}

interface FieldChange {
  field: string
  label: string
  before: unknown
  after: unknown
}

// Every field whose value differs between two snapshots, including side
// effects of the patch (e.g. the reason cleared when a record reopens).
function diffFields(defs: RecordsFieldSetting[], before: Record<string, unknown> | null, after: Record<string, unknown>): FieldChange[] {
  const labels = new Map(defs.map(d => [d.key, d.label]))
  const keys = new Set([...Object.keys(before ?? {}), ...Object.keys(after)])
  const changes: FieldChange[] = []
  for (const key of keys) {
    const b = before?.[key] ?? null
    const a = after[key] ?? null
    const empty = (v: unknown) => v === null || (Array.isArray(v) && v.length === 0)
    if (before === null && empty(a)) continue
    if (JSON.stringify(b) !== JSON.stringify(a)) {
      changes.push({ field: key, label: labels.get(key) ?? key, before: b, after: a })
    }
  }
  return changes
}

function changeSummary(changes: FieldChange[]): string {
  return changes.length === 0 ? 'No fields changed.' : `Changed: ${changes.map(c => c.label).join(', ')}.`
}

// A record's page as an absolute link, or null when the site URL isn't configured.
function recordUrl(tenant: TenantContext, typeKey: string, id: string): string | null {
  let site: string
  try {
    site = getSiteUrl()
  } catch {
    return null
  }
  return `${site}${tenant.orgSlug ? `/@${tenant.orgSlug}` : ''}/records/${typeKey}/${id}`
}

function recordOut(record: RecordsHydratedRecord, rules: ReturnType<typeof closingRulesOf>, tenant: TenantContext) {
  return {
    id: record.id,
    type: record.recordType,
    name: record.name,
    status: record.status,
    closed: isClosedStatus(rules, record.status),
    url: recordUrl(tenant, record.recordType, record.id),
    fields: record.fields,
    createdAt: record.createdAt.toISOString(),
    updatedAt: record.updatedAt.toISOString()
  }
}

interface LinkedRecordOut {
  id: string
  name: string
  status: string | null
  closed: boolean
  assignees: Array<{ id: string, name: string, contact?: true }>
  url: string | null
}

// Names the users and contacts (`record:<id>`) people fields name.
async function peopleNames(tx: Tx, tenant: TenantContext, ids: string[]): Promise<Map<string, { name: string, contact: boolean }>> {
  const unique = [...new Set(ids)]
  const userIds = unique.filter(id => !isRecordsPersonRef(id))
  const names = new Map<string, { name: string, contact: boolean }>()
  if (userIds.length > 0) {
    const users = await tx.selectFrom('users').select(['id', 'display_name']).where('id', 'in', userIds).execute()
    for (const u of users) names.set(u.id, { name: u.display_name, contact: false })
  }
  const personIds = unique.filter(isRecordsPersonRef).map(recordsPersonRefId)
  for (const p of await recordsPeopleRecordsNamed(tx, tenant, personIds)) names.set(p.id, { name: p.name, contact: true })
  return names
}

// Everyone the record's people fields name: { id: { name, contact } }.
async function peopleOf(
  tx: Tx,
  tenant: TenantContext,
  record: RecordsHydratedRecord,
  defs: RecordsFieldSetting[]
): Promise<Record<string, { name: string, contact: boolean }>> {
  const ids = defs.filter(d => d.storage === 'user_refs')
    .flatMap(d => [record.fields[d.key] ?? []].flat())
    .filter((id): id is string => typeof id === 'string')
  return Object.fromEntries(await peopleNames(tx, tenant, ids))
}

// The record's fields with each linked record in a connection field (a task's
// subtasks, its parent) carrying its status, closed flag, assignees and link,
// so a task list reads without opening every task. Linked records the caller
// can't open are left as they are.
async function withLinkedDetails(
  tx: Tx,
  tenant: TenantContext,
  record: RecordsHydratedRecord,
  defs: RecordsFieldSetting[]
): Promise<Record<string, unknown>> {
  const connDefs = defs.filter(d => d.storage === 'connections' && d.target)
  const idsByType = new Map<string, Set<string>>()
  for (const def of connDefs) {
    for (const value of (record.fields[def.key] ?? []) as RecordsConnectedRecord[]) {
      if (value.hidden) continue
      const ids = idsByType.get(def.target!) ?? new Set<string>()
      ids.add(value.id)
      idsByType.set(def.target!, ids)
    }
  }
  if (idsByType.size === 0) return record.fields

  const linked = new Map<string, Omit<LinkedRecordOut, 'assignees'> & { assigneeIds: string[] }>()
  for (const [typeKey, ids] of idsByType) {
    const type = await getRecordType(tx, typeKey)
    if (!type) continue
    const typeDefs = (await getRecordTypeFields(tx, typeKey)).filter(d => !d.orphan)
    const rules = closingRulesOf(type, typeDefs)
    const assigneeKeys = await recordsAccessGrantingKeys(tx, typeKey)
    const rows = await tx
      .selectFrom('records_entries')
      .selectAll()
      .where('record_type', '=', typeKey)
      .where('id', 'in', [...ids])
      .execute()
    for (const r of await hydrateRecords(tx, tenant, typeKey, rows)) {
      linked.set(r.id, {
        id: r.id,
        name: r.name,
        status: r.status,
        closed: isClosedStatus(rules, r.status),
        url: recordUrl(tenant, typeKey, r.id),
        assigneeIds: assigneeKeys.flatMap(k => [r.fields[k] ?? []].flat() as string[])
      })
    }
  }

  const userNames = await peopleNames(tx, tenant, [...linked.values()].flatMap(l => l.assigneeIds))

  const fields = { ...record.fields }
  for (const def of connDefs) {
    fields[def.key] = ((record.fields[def.key] ?? []) as RecordsConnectedRecord[]).map((value): RecordsConnectedRecord | LinkedRecordOut => {
      const l = linked.get(value.id)
      if (!l) return value
      const { assigneeIds, ...rest } = l
      return {
        ...rest,
        assignees: assigneeIds.map(id => ({
          id,
          name: userNames.get(id)?.name || (isRecordsPersonRef(id) ? 'Contact' : 'Unknown user'),
          ...(isRecordsPersonRef(id) ? { contact: true } : {})
        }))
      }
    })
  }
  return fields
}

async function typeContext(tx: Tx, tenant: TenantContext, typeKey: string) {
  const type = await requireRecordType(tx, typeKey, tenant)
  const defs = (await getRecordTypeFields(tx, typeKey)).filter(d => !d.orphan)
  return { type, defs, rules: closingRulesOf(type, defs) }
}

// The first primary (else first) address of each address field. Driver
// entries all carry the address as `value`.
function primaryAddresses(record: RecordsHydratedRecord, defs: RecordsFieldSetting[]): Record<string, string> {
  const out: Record<string, string> = {}
  for (const def of defs) {
    if (def.storage !== 'channels') continue
    const entries = (record.fields[def.key] ?? []) as Array<{ value: string, isPrimary?: boolean }>
    const pick = entries.find(e => e.isPrimary) ?? entries[0]
    if (pick) out[def.key] = pick.value
  }
  return out
}

// Filter operators a field's storage driver adds (an address field's consent), for views filters.
function filterOpsOf(def: RecordsFieldSetting) {
  const ops = recordsExtraFilterOps(def)
  return ops.length > 0 ? { filterOps: ops } : {}
}

// A registered kind's field: the JSON Schema its value must match and its
// settings, or that its layer isn't loaded.
function registeredKindOf(def: RecordsFieldSetting) {
  if (!isRecordsLayerFieldKind(def.kind)) return {}
  const server = getRecordsFieldKindServer(def.kind)
  if (!getRecordsFieldKind(def.kind) || !server) return { unavailable: true }
  return {
    valueSchema: z.toJSONSchema(server.schema, { unrepresentable: 'any' }),
    ...(def.settings && Object.keys(def.settings).length > 0 ? { settings: def.settings } : {})
  }
}

async function lastActivity(tx: Tx, ids: string[]): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map()
  const rows = await tx
    .selectFrom('records_activity')
    .select(['record_id', eb => eb.fn.max('created_at').as('last')])
    .where('record_id', 'in', ids)
    .groupBy('record_id')
    .execute()
  return new Map(rows.map(r => [r.record_id, new Date(r.last as unknown as string).toISOString()]))
}

// ─── Read tools ─────────────────────────────────────────────────────────────

export const listRecordTypesTool = defineMcpTool({
  name: 'records_list_types',
  title: 'List Record Types',
  description: 'List the record types you can read (tasks, items, contacts when the CRM is on, and any the org created), with their fields, options, which statuses mean closed and the reasons for closing. A field of kind rich_text (the description of a task) holds Markdown, where ==text== highlights in yellow, =={red}text== highlights in another color and {red}text{/red} colors the text (colors: yellow, red, teal, green, purple); records_begin_image_upload adds an image to one. A type with a due date (dueField) also has reminder (how long before the due date the record\'s assignees, or whoever set it, get a reminder) and repeat (closing a record that repeats makes the next one, due one interval later); both need the record to have a due date. A field\'s filterOps are filter operators it takes beyond its kind\'s (an address field\'s consent), each with the choices its params accept. A field whose kind another layer adds (a kind with a dot, e.g. billing.money) has valueSchema, the JSON Schema of its value, and settings when its value must also meet them; unavailable means the layer that provides its kind isn\'t loaded, so it can\'t be written or filtered. A connection with reverseField is two-way: its links also show in that field of the target type, and setting either side sets both. A people field (user_select) holds user ids; one with peopleType can also name records of that type (contacts) as "record:<contact id>", which lists them on the record without sharing it with them, telling them or reminding them. A people field marked selfService lets anyone who can see the record add or remove themselves, without edit access: { "values": [{ "value": "<your user id>" }] }, with "delete": true to remove. A field marked searchable is matched by records_search\'s query, along with the name and any email addresses or phone numbers. Call this before creating or updating records so you know the field keys and allowed values — and before creating a record type, so you reuse or extend one that already fits.',
  appId: 'records',
  scope: 'records.read',
  readOnly: true,
  input: z.object({ org: orgInput }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, 'records.read', async (tx, tenant) => {
      const types: RecordTypeSetting[] = (await getRecordTypes(tx)).filter(t => !t.orphan && !t.hidden)
      const out = []
      const peopleType = await recordsPeopleTypeKey(tx)
      for (const type of types) {
        const caps = await resolveTypeCapabilities(tx, tenant, type.key)
        if (!caps.read) continue
        const defs = (await getRecordTypeFields(tx, type.key)).filter(d => !d.orphan && !d.hidden)
        const rules = closingRulesOf(type, defs)
        out.push({
          key: type.key,
          label: type.label,
          labelSingular: type.labelSingular,
          canCreate: caps.create,
          canUpdate: caps.update,
          statusField: rules.statusKey,
          closedStatuses: rules.closedStatuses,
          closedReasonField: rules.reasonKey,
          dueField: defs.find(d => d.due)?.key ?? null,
          fields: defs.map(d => ({
            key: d.key,
            label: d.label,
            kind: d.kind,
            required: d.required,
            ...(d.searchable ? { searchable: true } : {}),
            ...(d.multiple ? { multiple: true } : {}),
            ...(d.peopleRecords && peopleType ? { peopleType } : {}),
            ...(d.selfService ? { selfService: true } : {}),
            ...(d.channelType ? { channelType: d.channelType } : {}),
            ...(d.single ? { single: true } : {}),
            ...(d.target ? { target: d.target } : {}),
            ...pairOf(d),
            ...registeredKindOf(d),
            ...filterOpsOf(d),
            ...(d.options
              ? {
                  options: Object.fromEntries(Object.entries(d.options)
                    .filter(([, o]) => !o.deleted)
                    .map(([k, o]) => [k, {
                      label: o.label,
                      ...(o.closed ? { closed: true } : {}),
                      ...(o.revokesConsent ? { revokesConsent: true } : {})
                    }]))
                }
              : {})
          }))
        })
      }
      return text(`${out.length} record type(s)`, {
        types: out,
        canManageSchema: tenant.perms.has('records.schema.manage'),
        kinds: availableAdminFieldKinds()
      })
    })
  }
})

export const searchRecordsTool = defineMcpTool({
  name: 'records_search',
  title: 'Search Records',
  description: 'Search records of one type by text (matches names, any email addresses or phone numbers, and the fields records_list_types marks searchable, such as a task\'s description), status, or an exact email/phone. Closed records are left out unless includeClosed is true. Each result has its primary addresses, status, last activity and a url to its page, so you can tell records with the same name apart and link to them.',
  appId: 'records',
  scope: 'records.read',
  readOnly: true,
  input: z.object({
    org: orgInput,
    type: typeInput,
    query: z.string().max(200).optional().describe('Text to look for in names, emails, phone numbers and searchable fields.'),
    status: z.string().max(41).optional().describe('Only records with this status key.'),
    channel: z.string().max(320).optional().describe('An exact email address or phone number.'),
    includeClosed: z.boolean().optional(),
    limit: z.number().int().min(1).max(50).optional(),
    offset: z.number().int().min(0).optional()
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, 'records.read', async (tx, tenant) => {
      await requireTypePermission(tx, tenant, input.type, 'read')
      const { defs, rules } = await typeContext(tx, tenant, input.type)
      const limit = input.limit ?? 10
      const base = {
        q: input.query,
        filters: input.status && rules.statusKey ? { [rules.statusKey]: input.status } : undefined,
        excludeStatuses: input.includeClosed || input.status ? undefined : rules.closedStatuses,
        sort: 'updated_at',
        dir: 'desc' as const
      }

      let rows: Awaited<ReturnType<typeof listRecords>>['items']
      let total: number
      if (input.channel) {
        // An exact address may sit in any of the type's channel fields.
        const seen = new Map<string, (typeof rows)[number]>()
        for (const def of defs.filter(d => d.storage === 'channels')) {
          const res = await listRecords(tx, tenant, input.type, {
            ...base,
            filters: { ...base.filters, [def.key]: input.channel },
            limit: 100
          })
          for (const item of res.items) seen.set(item.id, item)
        }
        const all = [...seen.values()]
        total = all.length
        const start = input.offset ?? 0
        rows = all.slice(start, start + limit)
      } else {
        const res = await listRecords(tx, tenant, input.type, { ...base, limit, offset: input.offset })
        rows = res.items
        total = res.total
      }

      const hydrated = await hydrateRecords(tx, tenant, input.type, rows)
      const last = await lastActivity(tx, hydrated.map(r => r.id))
      const records = hydrated.map(r => ({
        id: r.id,
        name: r.name,
        status: r.status,
        closed: isClosedStatus(rules, r.status),
        url: recordUrl(tenant, input.type, r.id),
        addresses: primaryAddresses(r, defs),
        updatedAt: r.updatedAt.toISOString(),
        lastActivityAt: last.get(r.id) ?? null
      }))
      return text(`${records.length} of ${total} record(s)`, {
        records,
        total,
        hasMore: (input.offset ?? 0) + records.length < total
      })
    })
  }
})

// The type of the record with this id, when the caller may read that type.
// Otherwise the same 404 as a hidden record, so existence is never leaked.
async function readableTypeOf(tx: Tx, tenant: TenantContext, id: string): Promise<string> {
  const row = await tx.selectFrom('records_entries').select('record_type').where('id', '=', id).executeTakeFirst()
  if (row && await resolveTypePermission(tx, tenant, row.record_type, 'read')) return row.record_type
  throw createError({ statusCode: 404, statusMessage: 'Record not found.' })
}

export const getRecordTool = defineMcpTool({
  name: 'records_get',
  title: 'Get Record',
  description: 'Get one record with all its fields and a url to its page. Each linked record in a connection field (a task\'s subtasks, its parent) comes with its status, whether it is closed (done), its assignees by name and its url. `people` names everyone its people fields (assignees) hold, marking contacts with contact: true. For a contact\'s addresses with their consent state, use crm_get_addresses.',
  appId: 'records',
  scope: 'records.read',
  readOnly: true,
  input: z.object({
    org: orgInput,
    type: typeInput.optional().describe('Record type key, e.g. "task" or "contacts". Leave it out when you only have the id (e.g. from a page url); the record\'s own type is used.'),
    id: idInput
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, 'records.read', async (tx, tenant) => {
      const type = input.type ?? await readableTypeOf(tx, tenant, input.id)
      await requireTypePermission(tx, tenant, type, 'read')
      const { defs, rules } = await typeContext(tx, tenant, type)
      await assertRecordVisible(tx, tenant, type, input.id)
      const record = await getRecord(tx, tenant, type, input.id)

      return text(`Record ${record.id}`, {
        record: { ...recordOut(record, rules, tenant), fields: await withLinkedDetails(tx, tenant, record, defs) },
        people: await peopleOf(tx, tenant, record, defs),
        linkedUserId: record.userId,
        canEdit: await canUpdateRecord(tx, tenant, type, input.id)
      })
    })
  }
})

export const listTimelineTool = defineMcpTool({
  name: 'records_list_timeline',
  title: 'List Timeline',
  description: 'List a record\'s comments and activity (field changes, addresses added or removed, consent changes), newest first. Pass the returned cursors to get older entries.',
  appId: 'records',
  scope: 'records.read',
  readOnly: true,
  input: z.object({
    org: orgInput,
    type: typeInput,
    id: idInput,
    limit: z.number().int().min(1).max(50).optional(),
    commentsCursor: z.string().max(100).optional(),
    activityCursor: z.string().max(100).optional()
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, 'records.read', async (tx, tenant) => {
      await requireTypePermission(tx, tenant, input.type, 'read')
      await requireRecordType(tx, input.type, tenant)
      await assertRecordVisible(tx, tenant, input.type, input.id)
      const limit = input.limit ?? 20
      const comments = await listComments(tx, input.id, { limit, before: input.commentsCursor })
      const activity = await listActivity(tx, input.id, { limit, before: input.activityCursor }, { ctx: tenant, typeKey: input.type })
      const entries = [
        ...comments.items.map(c => ({
          kind: 'comment' as const,
          id: c.id,
          at: c.createdAt.toISOString(),
          author: c.authorName,
          viaClient: c.viaClient,
          body: c.body
        })),
        ...activity.items.map(a => ({
          kind: 'activity' as const,
          id: a.id,
          at: a.createdAt.toISOString(),
          author: a.actorName,
          viaClient: a.viaClient,
          action: a.action,
          field: a.fieldKey,
          before: a.oldValue,
          after: a.newValue,
          note: a.note
        }))
      ].sort((x, y) => y.at.localeCompare(x.at))
      return text(`${entries.length} timeline entr${entries.length === 1 ? 'y' : 'ies'}`, {
        entries,
        commentsCursor: comments.nextCursor,
        activityCursor: activity.nextCursor
      })
    })
  }
})

// ─── Write tools ────────────────────────────────────────────────────────────

const shareInput = z.boolean().optional().describe('Set true to assign someone (an assignee or other access-granting people field) who can\'t see the record yet, or to move an existing task under a parent other people can see; either shares it (a task under a parent is seen by everyone who sees the parent). Without it the call is refused and says who it would be shared with, so confirm with the user first.')

export const createRecordTool = defineMcpTool({
  name: 'records_create',
  title: 'Create Record',
  description: 'Create a record, e.g. a task from a meeting or a contact from a business card. `fields.name` is required. Email and phone fields take an array of addresses. Adding an address never opts the person in to anything; record consent separately with crm_set_consent. To create several records, use records_create_many.',
  appId: 'records',
  scope: 'records.write',
  input: z.object({ org: orgInput, type: typeInput, fields: fieldsInput, share: shareInput }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, 'records.write', async (tx, tenant) => {
      await requireTypePermission(tx, tenant, input.type, 'create')
      const { defs, rules } = await typeContext(tx, tenant, input.type)
      const record = await applyFieldPatch(tx, tenant, input.type, null, input.fields, {
        sharing: input.share ? 'confirmed' : 'ask'
      })
      const changes = diffFields(defs, null, record.fields)
      return text(`Created ${record.name} (${record.id}). ${changeSummary(changes)}`, {
        record: recordOut(record, rules, tenant),
        changes
      })
    })
  }
})

async function updateOne(
  tx: Tx,
  tenant: TenantContext,
  typeKey: string,
  defs: RecordsFieldSetting[],
  id: string,
  fields: Record<string, unknown>,
  share: boolean | undefined
) {
  await assertRecordVisible(tx, tenant, typeKey, id)
  const canEdit = await requireRecordPatch(tx, tenant, typeKey, id, fields)
  await runRecordsPatchGuards(tx, { typeKey, recordId: id, fields })
  const before = await getRecord(tx, tenant, typeKey, id)
  const record = await applyFieldPatch(tx, tenant, typeKey, id, fields, {
    sharing: share ? 'confirmed' : 'ask',
    selfOnly: !canEdit
  })
  return { record, changes: diffFields(defs, before.fields, record.fields) }
}

export const updateRecordTool = defineMcpTool({
  name: 'records_update',
  title: 'Update Record',
  description: 'Change fields on a record. Only the fields you pass change. Returns each changed field\'s value before and after, so the change can be shown and undone. To close a record use records_close; to change consent use crm_set_consent. To change several records, use records_update_many.',
  appId: 'records',
  scope: 'records.write',
  input: z.object({ org: orgInput, type: typeInput, id: idInput, fields: fieldsInput, share: shareInput }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, 'records.write', async (tx, tenant) => {
      const { defs, rules } = await typeContext(tx, tenant, input.type)
      const { record, changes } = await updateOne(tx, tenant, input.type, defs, input.id, input.fields, input.share)
      return text(`Updated ${record.name}. ${changeSummary(changes)}`, {
        record: recordOut(record, rules, tenant),
        changes
      })
    })
  }
})

const closeReasonInput = z.string().max(41).optional().describe('Reason option key, from the type\'s closedReasonField options.')
const closeStatusInput = z.string().max(41).optional().describe('Which closed status to use when the type has several. Defaults to the first.')

// The status (and reason) a close writes, checked against the type's closing rules.
function closePatch(
  typeKey: string,
  rules: ReturnType<typeof closingRulesOf>,
  status: string | undefined,
  reason: string | undefined
): Record<string, unknown> {
  if (!rules.statusKey || rules.closedStatuses.length === 0) {
    throw createError({ statusCode: 400, statusMessage: `${typeKey} records can't be closed: no status counts as closed.` })
  }
  const closed = status ?? rules.closedStatuses[0]!
  if (!rules.closedStatuses.includes(closed)) {
    throw createError({ statusCode: 400, statusMessage: `${closed} is not a closed status. Closed statuses: ${rules.closedStatuses.join(', ')}` })
  }
  if (reason && !rules.reasonKey) {
    throw createError({ statusCode: 400, statusMessage: `${typeKey} records have no reason field; close without a reason.` })
  }
  const patch: Record<string, unknown> = { [rules.statusKey]: closed }
  if (rules.reasonKey && reason !== undefined) patch[rules.reasonKey] = reason
  return patch
}

async function closeOne(
  tx: Tx,
  tenant: TenantContext,
  typeKey: string,
  defs: RecordsFieldSetting[],
  id: string,
  patch: Record<string, unknown>
) {
  await assertRecordVisible(tx, tenant, typeKey, id)
  await requireRecordUpdate(tx, tenant, typeKey, id)
  const before = await getRecord(tx, tenant, typeKey, id)
  const record = await applyFieldPatch(tx, tenant, typeKey, id, patch)
  return { record, changes: diffFields(defs, before.fields, record.fields) }
}

function revokesConsent(defs: RecordsFieldSetting[], rules: ReturnType<typeof closingRulesOf>, reason: string | undefined): boolean {
  const reasonDef = rules.reasonKey ? defs.find(d => d.key === rules.reasonKey) : undefined
  return !!reason && !!reasonDef?.options?.[reason]?.revokesConsent
}

export const closeRecordTool = defineMcpTool({
  name: 'records_close',
  title: 'Close Record',
  description: 'Close (archive) a record by setting a closed status — for a task, mark it done. When the type has a reason field, a reason is required (see closedReasonField in records_list_types). A reason marked revokesConsent (e.g. "asked to be removed") also turns off every consent on the record\'s addresses, including for other records that share them. Reopen a record by setting an open status with records_update. To close several records, use records_close_many.',
  appId: 'records',
  scope: 'records.write',
  input: z.object({
    org: orgInput,
    type: typeInput,
    id: idInput,
    reason: closeReasonInput,
    status: closeStatusInput
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, 'records.write', async (tx, tenant) => {
      const { defs, rules } = await typeContext(tx, tenant, input.type)
      const patch = closePatch(input.type, rules, input.status, input.reason)
      const { record, changes } = await closeOne(tx, tenant, input.type, defs, input.id, patch)
      const revoked = revokesConsent(defs, rules, input.reason)
      return text(
        `Closed ${record.name}.${revoked ? ' Consent on its addresses was revoked.' : ''} ${changeSummary(changes)}`,
        { record: recordOut(record, rules, tenant), changes, consentRevoked: revoked }
      )
    })
  }
})

export const addCommentTool = defineMcpTool({
  name: 'records_add_comment',
  title: 'Add Comment',
  description: 'Add a note to a record\'s timeline, e.g. "Met on Sunday, wants to help with the youth group." The body is Markdown, like a rich_text field. To show an image in the comment, upload it first with records_begin_image_upload and put the markdown records_complete_image_upload returns in the body.',
  appId: 'records',
  scope: 'records.write',
  input: z.object({
    org: orgInput,
    type: typeInput,
    id: idInput,
    body: z.string().min(1).max(10000)
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, 'records.write', async (tx, tenant) => {
      await requireTypePermission(tx, tenant, input.type, 'read')
      await requireRecordType(tx, input.type, tenant)
      await assertRecordVisible(tx, tenant, input.type, input.id)
      const comment = await addComment(tx, tenant, input.id, { body: input.body })
      return text('Comment added.', {
        comment: { id: comment.id, body: comment.body, createdAt: comment.createdAt.toISOString() }
      })
    })
  }
})

const commentIdInput = z.string().uuid().describe('Comment id, from records_list_timeline.')

// Loads a comment's record and applies the comment routes' checks: the record
// type's app gate and record visibility. The author may change their own
// comment; the type's delete permission lets a caller change anyone's.
async function commentAccess(tx: Tx, tenant: TenantContext, commentId: string) {
  const ref = await getCommentRecord(tx, commentId)
  if (!ref) throw createError({ statusCode: 404, statusMessage: 'Comment not found.' })
  await requireTypePermission(tx, tenant, ref.recordType, 'read')
  await requireRecordType(tx, ref.recordType, tenant)
  await assertRecordVisible(tx, tenant, ref.recordType, ref.recordId)
  const canModerate = await resolveTypePermission(tx, tenant, ref.recordType, 'delete')
  return { ref, canModerate }
}

export const updateCommentTool = defineMcpTool({
  name: 'records_update_comment',
  title: 'Edit Comment',
  description: 'Replace the body of a comment on a record\'s timeline (comment ids come from records_list_timeline). You can edit your own comments; editing someone else\'s needs delete permission on the record type. The body is Markdown, as in records_add_comment. An image the comment already shows stays while its markdown stays in the body; one removed from the body is deleted. To add an image, upload it to the same record with records_begin_image_upload and put the markdown records_complete_image_upload returns in the body.',
  appId: 'records',
  scope: 'records.write',
  input: z.object({
    org: orgInput,
    commentId: commentIdInput,
    body: z.string().min(1).max(10000)
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, 'records.write', async (tx, tenant) => {
      const { canModerate } = await commentAccess(tx, tenant, input.commentId)
      const comment = await updateComment(tx, tenant, input.commentId, input.body, { canModerate })
      return text('Comment updated.', {
        comment: {
          id: comment.id,
          body: comment.body,
          createdAt: comment.createdAt.toISOString(),
          editedAt: comment.editedAt?.toISOString() ?? null,
          images: comment.images.map(i => ({ id: i.id, name: i.name }))
        }
      })
    })
  }
})

export const deleteCommentTool = defineMcpTool({
  name: 'records_delete_comment',
  title: 'Delete Comment',
  description: 'Delete a comment from a record\'s timeline, with the images it shows. It cannot be undone. You can delete your own comments; deleting someone else\'s needs delete permission on the record type.',
  appId: 'records',
  scope: 'records.write',
  destructive: true,
  input: z.object({
    org: orgInput,
    commentId: commentIdInput
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, 'records.write', async (tx, tenant) => {
      const { canModerate } = await commentAccess(tx, tenant, input.commentId)
      await deleteComment(tx, tenant, input.commentId, { canModerate })
      return text('Comment deleted.', { ok: true, commentId: input.commentId })
    })
  }
})

// ─── Image uploads ──────────────────────────────────────────────────────────
// Images shown in a comment or a rich_text field, in the same two steps as
// attachment uploads. The image waits as the caller's draft on the record
// until a comment or field write shows it; a draft nothing takes within a day
// is deleted.

async function assertCanComment(tx: Tx, tenant: TenantContext, typeKey: string, id: string) {
  await requireTypePermission(tx, tenant, typeKey, 'read')
  await requireRecordType(tx, typeKey, tenant)
  await assertRecordVisible(tx, tenant, typeKey, id)
}

export const beginImageUploadTool = defineMcpTool({
  name: 'records_begin_image_upload',
  title: 'Start Image Upload',
  description: `Start uploading an image (PNG, JPEG, GIF, WebP or AVIF, max ${RECORDS_ATTACHMENT_MAX_MB} MB) to show inside a comment or a rich_text field (e.g. a description) of a record. Returns a presigned uploadUrl. Next: PUT the raw bytes to uploadUrl with the file's Content-Type within the hour (e.g. \`curl -X PUT -H 'Content-Type: <mime>' -T <path> "<uploadUrl>"\`), call records_complete_image_upload with the returned key, then put the markdown it returns in a records_add_comment body or a rich_text field value in records_update.`,
  appId: 'records',
  scope: 'records.write',
  input: z.object({
    org: orgInput,
    type: typeInput,
    id: idInput,
    filename: z.string().trim().min(1).max(255),
    mime: z.string().min(1).max(255).describe('The image\'s type, e.g. "image/png".'),
    size: z.number().int().min(0).describe('File size in bytes.')
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, 'records.write', async (tx, tenant) => {
      await assertCanComment(tx, tenant, input.type, input.id)
      const upload = await beginDraftImageUpload(tx, tenant, input.id, {
        filename: input.filename,
        mime: input.mime,
        size: input.size
      })
      return text(`PUT the image to uploadUrl, then call records_complete_image_upload with key ${upload.key}.`, {
        uploadUrl: upload.uploadUrl,
        key: upload.key,
        expiresAt: upload.expiresAt.toISOString(),
        method: 'PUT',
        headers: { 'Content-Type': input.mime }
      })
    })
  }
})

export const completeImageUploadTool = defineMcpTool({
  name: 'records_complete_image_upload',
  title: 'Finish Image Upload',
  description: 'Finish an image started with records_begin_image_upload, after its bytes were PUT to uploadUrl. Returns `markdown` to put, within a day, in the body of records_add_comment or in a rich_text field value with records_update, on the same record; the comment or field then shows the image. It never appears among the record\'s attachments. Pass the same type and id as the begin call. A key works once.',
  appId: 'records',
  scope: 'records.write',
  input: z.object({
    org: orgInput,
    type: typeInput,
    id: idInput,
    key: z.string().min(1).max(512).describe('The key records_begin_image_upload returned.'),
    filename: z.string().trim().min(1).max(255).describe('The image\'s name, used as its alt text.')
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, 'records.write', async (tx, tenant) => {
      await assertCanComment(tx, tenant, input.type, input.id)
      const file = await completeDraftImageUpload(tx, tenant, input.id, {
        key: input.key,
        filename: input.filename
      })
      const markdown = `![${file.name.replace(/[[\]\\]/g, '')}](attachment:${file.id})`
      return text(`Uploaded ${file.name}. Put ${markdown} in a comment body or rich_text field value to show it.`, {
        file: { id: file.id, name: file.name, mime: file.mime, size: file.size },
        markdown
      })
    })
  }
})

// ─── Attachment uploads ─────────────────────────────────────────────────────
// Two steps, so the bytes go straight to storage: begin hands out a presigned
// PUT URL, complete puts the stored file on the field. Both check what the
// attachments route checks.

const attachmentFieldInput = z.string().min(1).max(64)
  .describe('Key of an attachments (files) field on the type, from records_list_types.')

async function attachmentsFieldOf(tx: Tx, tenant: TenantContext, typeKey: string, id: string, fieldKey: string) {
  const context = await typeContext(tx, tenant, typeKey)
  await assertRecordVisible(tx, tenant, typeKey, id)
  await requireRecordUpdate(tx, tenant, typeKey, id)
  const def = context.defs.find(d => d.key === fieldKey)
  if (!def || def.kind !== 'attachments') {
    throw createError({ statusCode: 400, statusMessage: `${fieldKey}: not an attachments field of ${typeKey}` })
  }
  return { ...context, def }
}

export const beginAttachmentUploadTool = defineMcpTool({
  name: 'records_begin_attachment_upload',
  title: 'Start File Upload',
  description: `Start adding a file (max ${RECORDS_ATTACHMENT_MAX_MB} MB) to a record's attachments field. Returns a presigned uploadUrl. Next: PUT the raw bytes to uploadUrl with the file's Content-Type within the hour (e.g. \`curl -X PUT -H 'Content-Type: <mime>' -T <path> "<uploadUrl>"\`), then call records_complete_attachment_upload with the returned key.`,
  appId: 'records',
  scope: 'records.write',
  input: z.object({
    org: orgInput,
    type: typeInput,
    id: idInput,
    field: attachmentFieldInput,
    filename: z.string().trim().min(1).max(255),
    mime: z.string().min(1).max(255).describe('The file\'s type, e.g. "image/png" or "application/pdf".'),
    size: z.number().int().min(0).describe('File size in bytes.')
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, 'records.write', async (tx, tenant) => {
      await attachmentsFieldOf(tx, tenant, input.type, input.id, input.field)
      const upload = await beginRecordAttachmentUpload(tx, input.id, input.field, {
        filename: input.filename,
        mime: input.mime,
        size: input.size
      })
      return text(`PUT the file to uploadUrl, then call records_complete_attachment_upload with key ${upload.key}.`, {
        uploadUrl: upload.uploadUrl,
        key: upload.key,
        expiresAt: upload.expiresAt.toISOString(),
        method: 'PUT',
        headers: { 'Content-Type': input.mime }
      })
    })
  }
})

export const completeAttachmentUploadTool = defineMcpTool({
  name: 'records_complete_attachment_upload',
  title: 'Finish File Upload',
  description: 'Finish a file started with records_begin_attachment_upload, after its bytes were PUT to uploadUrl: puts it last on the record\'s attachments field and notes the change on the timeline. Pass the same type, id and field as the begin call. A key works once.',
  appId: 'records',
  scope: 'records.write',
  input: z.object({
    org: orgInput,
    type: typeInput,
    id: idInput,
    field: attachmentFieldInput,
    key: z.string().min(1).max(512).describe('The key records_begin_attachment_upload returned.'),
    filename: z.string().trim().min(1).max(255).describe('The name the file shows under.')
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, 'records.write', async (tx, tenant) => {
      const { defs, rules, def } = await attachmentsFieldOf(tx, tenant, input.type, input.id, input.field)
      const before = await getRecord(tx, tenant, input.type, input.id)
      const file = await completeRecordAttachmentUpload(tx, tenant, input.id, def.key, {
        key: input.key,
        filename: input.filename
      })
      await tx.updateTable('records_entries').set({ updated_at: new Date() }).where('id', '=', input.id).execute()
      const record = await getRecord(tx, tenant, input.type, input.id)
      await recordRecordsActivity(tx, tenant, input.id, 'field_changed', {
        fieldKey: def.key,
        old: activityValue(def, before.fields[def.key] ?? []),
        new: activityValue(def, record.fields[def.key] ?? [])
      })
      return text(`Added ${file.name} to ${def.label} on ${record.name}.`, {
        file,
        record: recordOut(record, rules, tenant),
        changes: diffFields(defs, before.fields, record.fields)
      })
    })
  }
})

// ─── Bulk write tools ───────────────────────────────────────────────────────
// Each item runs in its own savepoint, so one that fails rolls back alone. A
// share refusal on any item refuses the whole call, so every share is confirmed at once.

const BULK_MAX = 100

type Outcome<R> = { ok: true, value: R } | { ok: false, error: unknown }

async function eachInSavepoint<I, R>(tx: Tx, items: I[], fn: (item: I) => Promise<R>): Promise<Outcome<R>[]> {
  const out: Outcome<R>[] = []
  for (const item of items) {
    await sql`savepoint records_bulk_item`.execute(tx)
    try {
      const value = await fn(item)
      await sql`release savepoint records_bulk_item`.execute(tx)
      out.push({ ok: true, value })
    } catch (error) {
      await sql`rollback to savepoint records_bulk_item`.execute(tx)
      out.push({ ok: false, error })
    }
  }
  return out
}

function errorText(error: unknown): string {
  return mcpError(error).content.map(c => c.text).join(' ')
}

function refuseUnconfirmedShares(outcomes: Outcome<unknown>[], labels: string[]): void {
  const refused = outcomes.flatMap((o, i) =>
    !o.ok && (o.error as { data?: { code?: string } } | null)?.data?.code === RECORDS_SHARE_CONFIRMATION
      ? [`${labels[i]}: ${errorText(o.error)}`]
      : [])
  if (refused.length === 0) return
  throw createError({
    statusCode: 409,
    statusMessage: `Nothing was saved: ${refused.length} of these would share a record with people who can't see it yet. Confirm with the user, then resend with share: true. ${refused.join(' ')}`
  })
}

function bulkSummary(verb: string, done: number, total: number, unchanged: number, failures: string[]): string {
  const parts = [`${verb} ${done} of ${total}.`]
  if (unchanged > 0) parts.push(`${unchanged} had nothing to change.`)
  if (failures.length > 0) parts.push(`${failures.length} failed: ${failures.join('; ')}`)
  return parts.join(' ')
}

export const createRecordsTool = defineMcpTool({
  name: 'records_create_many',
  title: 'Create Records',
  description: `Create several records of one type in one call, e.g. the tasks from a meeting or the rows of a list. Use it instead of repeated records_create calls. Each entry is { fields }, as records_create takes them; fields.name is required. Records are created in order and reported one by one with their new ids: one that fails comes back with status "error" and the rest are still created. If any would share a record with someone who can't see it yet, nothing is created and the call says who; confirm with the user, then resend with share: true. Up to ${BULK_MAX} records per call.`,
  appId: 'records',
  scope: 'records.write',
  input: z.object({
    org: orgInput,
    type: typeInput,
    records: z.array(z.object({ fields: fieldsInput }).strict()).min(1).max(BULK_MAX),
    share: shareInput
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, 'records.write', async (tx, tenant) => {
      await requireTypePermission(tx, tenant, input.type, 'create')
      await requireRecordType(tx, input.type, tenant)
      const outcomes = await eachInSavepoint(tx, input.records, r => applyFieldPatch(tx, tenant, input.type, null, r.fields, {
        sharing: input.share ? 'confirmed' : 'ask'
      }))
      const labels = input.records.map((r, i) => typeof r.fields.name === 'string' && r.fields.name ? `"${r.fields.name}"` : `#${i + 1}`)
      refuseUnconfirmedShares(outcomes, labels)
      const results = outcomes.map((o, i) => o.ok
        ? { index: i, id: o.value.id, name: o.value.name, url: recordUrl(tenant, input.type, o.value.id), status: 'created' as const }
        : { index: i, status: 'error' as const, error: errorText(o.error) })
      const failures = results.flatMap((r, i) => r.status === 'error' ? [`${labels[i]}: ${r.error}`] : [])
      return text(bulkSummary('Created', results.length - failures.length, results.length, 0, failures), { results })
    })
  }
})

export const updateRecordsTool = defineMcpTool({
  name: 'records_update_many',
  title: 'Update Records',
  description: `Change fields on several records of one type in one call. Use it instead of repeated records_update calls whenever more than a couple of records change. Each update is { id, fields }; only the fields passed change, and every update may pass the same fields. Updates apply in order and are reported one by one: one that fails (not found, no edit access, a bad value) comes back with status "error" and the rest still save. Returns each record's changed fields before and after. If any update would share a record with someone who can't see it yet, nothing is saved and the call says who; confirm with the user, then resend with share: true. Up to ${BULK_MAX} updates per call. To close records use records_close_many.`,
  appId: 'records',
  scope: 'records.write',
  input: z.object({
    org: orgInput,
    type: typeInput,
    updates: z.array(z.object({ id: idInput, fields: fieldsInput }).strict()).min(1).max(BULK_MAX),
    share: shareInput
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, 'records.write', async (tx, tenant) => {
      const { defs } = await typeContext(tx, tenant, input.type)
      const outcomes = await eachInSavepoint(tx, input.updates, u =>
        updateOne(tx, tenant, input.type, defs, u.id, u.fields, input.share))
      refuseUnconfirmedShares(outcomes, input.updates.map(u => u.id))
      const results = outcomes.map((o, i) => o.ok
        ? {
            id: o.value.record.id,
            name: o.value.record.name,
            url: recordUrl(tenant, input.type, o.value.record.id),
            status: o.value.changes.length > 0 ? 'updated' as const : 'unchanged' as const,
            changes: o.value.changes
          }
        : { id: input.updates[i]!.id, status: 'error' as const, error: errorText(o.error) })
      const updated = results.filter(r => r.status === 'updated').length
      const unchanged = results.filter(r => r.status === 'unchanged').length
      const failures = results.flatMap(r => r.status === 'error' ? [`${r.id}: ${r.error}`] : [])
      return text(bulkSummary('Updated', updated, results.length, unchanged, failures), { results })
    })
  }
})

export const closeRecordsTool = defineMcpTool({
  name: 'records_close_many',
  title: 'Close Records',
  description: `Close several records of one type in one call, all with the same closed status and reason: for tasks, mark them done. Use it instead of repeated records_close calls. The rules are records_close's: when the type has a reason field, a reason is required, and a reason marked revokesConsent turns off every consent on each record's addresses. Records close in order and are reported one by one: one that fails comes back with status "error" and the rest still close. Up to ${BULK_MAX} ids per call.`,
  appId: 'records',
  scope: 'records.write',
  input: z.object({
    org: orgInput,
    type: typeInput,
    ids: z.array(idInput).min(1).max(BULK_MAX),
    reason: closeReasonInput,
    status: closeStatusInput
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, 'records.write', async (tx, tenant) => {
      const { defs, rules } = await typeContext(tx, tenant, input.type)
      const patch = closePatch(input.type, rules, input.status, input.reason)
      const ids = [...new Set(input.ids)]
      const outcomes = await eachInSavepoint(tx, ids, id => closeOne(tx, tenant, input.type, defs, id, patch))
      const results = outcomes.map((o, i) => o.ok
        ? {
            id: ids[i]!,
            name: o.value.record.name,
            url: recordUrl(tenant, input.type, ids[i]!),
            status: o.value.changes.length > 0 ? 'closed' as const : 'unchanged' as const,
            changes: o.value.changes
          }
        : { id: ids[i]!, status: 'error' as const, error: errorText(o.error) })
      const closed = results.filter(r => r.status === 'closed').length
      const unchanged = results.filter(r => r.status === 'unchanged').length
      const failures = results.flatMap(r => r.status === 'error' ? [`${r.id}: ${r.error}`] : [])
      const revoked = closed > 0 && revokesConsent(defs, rules, input.reason)
      return text(
        `${bulkSummary('Closed', closed, results.length, unchanged, failures)}${revoked ? ' Consent on the closed records\' addresses was revoked.' : ''}`,
        { results, consentRevoked: revoked }
      )
    })
  }
})

// ─── Schema tools ───────────────────────────────────────────────────────────

const optionsInput = z.record(
  z.string().regex(RECORDS_OPTION_KEY_RE),
  z.object({ label: z.string().trim().min(1).max(80), color: z.string().max(20).optional() }).strict()
).describe('Choices keyed by option key (lowercase slug), for dropdown, multi-select and tags fields.')

const reverseInput = z.object({
  label: z.string().trim().min(1).max(80).describe('Label of the field added to the target type, e.g. "Sites".'),
  key: z.string().regex(RECORDS_SCHEMA_SLUG_RE).optional().describe('Its key; made from the label when left out.')
}).strict()

const fieldSpecInput = z.object({
  key: z.string().regex(RECORDS_SCHEMA_SLUG_RE).describe('Field key: lowercase slug, e.g. "venue".'),
  label: z.string().trim().min(1).max(80),
  kind: z.string().describe('One of the kinds in records_list_types → kinds.'),
  required: z.boolean().optional(),
  searchable: z.boolean().optional().describe('Whether records_search\'s query matches this field. Text, long text and rich text fields are searchable by default; tags and multi-select fields can be made searchable, and so can fields of a kind another layer adds when that layer allows it; other kinds can\'t.'),
  options: optionsInput.optional(),
  channelType: z.string().max(41).optional().describe('Address fields only: "email" or "phone".'),
  target: z.string().max(41).optional().describe('Connection fields only: the record type it links to, e.g. "milestones".'),
  settings: z.record(z.string(), z.unknown()).optional().describe('Kinds with a dot (added by another layer) only: the extra settings that kind takes.'),
  selfService: z.boolean().optional().describe('People fields only: everyone who can see a record can add or remove themselves, without edit access (volunteers, who has read it).'),
  nesting: z.enum(['parent', 'children']).optional().describe('Connection fields only: makes the link a hierarchy. "children" puts the linked records under this type\'s records (a deliverable\'s tasks); "parent" puts this type\'s records under the linked one. The matching field is added to the other type, and whoever can see a record sees what sits under it.'),
  reverse: reverseInput.optional().describe('Connection fields without nesting only: makes the link two-way. A field with this label is added to the target type and shows the same links from there (Sites "Runs on" → Servers gets "Sites"); a link set on either side shows on both. No access comes with the link.')
}).strict()

// Where a two-way field's other half lives, for the caller to report.
function pairOf(field: RecordsFieldSetting): { reverseField?: { type: string, key: string } } {
  return field.pair && field.target && field.reverseKey ? { reverseField: { type: field.target, key: field.reverseKey } } : {}
}

async function addFieldTo(tx: Tx, tenant: TenantContext, typeKey: string, spec: z.infer<typeof fieldSpecInput>) {
  const kinds = availableAdminFieldKinds()
  if (!(kinds as readonly string[]).includes(spec.kind)) {
    throw createError({ statusCode: 400, statusMessage: `Unknown field kind ${spec.kind}. Kinds: ${kinds.join(', ')}` })
  }
  return await createField(tx, tenant, typeKey, {
    fieldKey: spec.key,
    kind: spec.kind,
    label: spec.label,
    required: spec.required,
    searchable: spec.searchable,
    options: spec.options,
    channelType: spec.channelType,
    target: spec.target,
    nesting: spec.nesting,
    reverse: spec.reverse,
    settings: spec.settings,
    selfService: spec.selfService
  })
}

export const createRecordTypeTool = defineMcpTool({
  name: 'records_create_type',
  title: 'Create Record Type',
  description: 'Create a new record type with its fields, for something the org wants to start tracking (events, venues, deliverables). Call records_list_types first: when an existing type fits, add fields to it with records_add_field instead of creating a near-duplicate. Every type gets a name field and a status field (open, done; done closes the record); list the other fields here, and change the status options with records_update_field.',
  appId: 'records',
  scope: 'records.schema.manage',
  input: z.object({
    org: orgInput,
    key: z.string().regex(RECORDS_SCHEMA_SLUG_RE).describe('Type key: lowercase slug, plural, e.g. "events".'),
    label: z.string().trim().min(1).max(80).describe('Plural label, e.g. "Events".'),
    labelSingular: z.string().trim().min(1).max(80).describe('e.g. "Event".'),
    icon: z.string().max(80).optional().describe('A Lucide icon name, e.g. "i-lucide-calendar".'),
    fields: z.array(fieldSpecInput).max(30).optional()
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, 'records.schema.manage', async (tx, tenant) => {
      const type = await createRecordType(tx, tenant, {
        typeKey: input.key,
        label: input.label,
        labelSingular: input.labelSingular,
        icon: input.icon
      })
      for (const spec of input.fields ?? []) await addFieldTo(tx, tenant, type.key, spec)
      const fields = (await getRecordTypeFields(tx, type.key)).filter(d => !d.orphan)
      return text(`Created record type ${type.label} with ${fields.length} field(s).`, {
        type: { key: type.key, label: type.label, labelSingular: type.labelSingular },
        fields: fields.map(f => ({ key: f.key, label: f.label, kind: f.kind, ...pairOf(f) }))
      })
    })
  }
})

export const addFieldTool = defineMcpTool({
  name: 'records_add_field',
  title: 'Add Field',
  description: 'Add a field to an existing record type, e.g. a "budget" number on deliverables. Prefer this over creating a new type when the use case is an extension of one that exists.',
  appId: 'records',
  scope: 'records.schema.manage',
  input: z.object({ org: orgInput, type: typeInput, field: fieldSpecInput }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, 'records.schema.manage', async (tx, tenant) => {
      await requireRecordType(tx, input.type, tenant)
      const field = await addFieldTo(tx, tenant, input.type, input.field)
      return text(`Added ${field.label} to ${input.type}.`, {
        field: { key: field.key, label: field.label, kind: field.kind, ...pairOf(field) }
      })
    })
  }
})

const optionsPatchInput = z.record(
  z.string().regex(RECORDS_OPTION_KEY_RE),
  z.object({
    label: z.string().trim().min(1).max(80).optional(),
    color: z.string().max(20).optional(),
    closed: z.boolean().optional().describe('Status field only: whether this status closes the record (done, abandoned). A status keeps at least one open and one closed option.')
  }).strict()
).describe('Choices keyed by option key (lowercase slug). A new choice needs a label; for an existing one pass only what changes.')

export const updateFieldTool = defineMcpTool({
  name: 'records_update_field',
  title: 'Update Field',
  description: 'Rename a field, add or relabel choices of a dropdown, multi-select, tags or status field — e.g. add a new quarter to a milestones field — mark which statuses close a record, put the choices in order, choose whether text search matches the field, let people add or remove themselves on a people field, or make a one-way connection two-way. Pass only what changes; options you pass are added or changed, others stay.',
  appId: 'records',
  scope: 'records.schema.manage',
  input: z.object({
    org: orgInput,
    type: typeInput,
    field: z.string().max(41).describe('The field key.'),
    label: z.string().trim().min(1).max(80).optional(),
    searchable: z.boolean().nullable().optional().describe('Whether records_search\'s query matches this field (text, long text, rich text, tags and multi-select fields, and kinds another layer adds when that layer allows it); null goes back to the default for its kind.'),
    options: optionsPatchInput.optional(),
    optionOrder: z.array(z.string().regex(RECORDS_OPTION_KEY_RE)).max(100).optional().describe('Option keys in display order (a status field\'s order is its board\'s column order); keys left out follow in their current order.'),
    reverse: reverseInput.optional().describe('A one-way connection field made with records_add_field or records_create_type only: makes it two-way by adding a field with this label to the target type. The links it already holds show on both sides.'),
    selfService: z.boolean().nullable().optional().describe('People fields holding several people only: whether everyone who can see a record can add or remove themselves, without edit access; null goes back to the default.')
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, 'records.schema.manage', async (tx, tenant) => {
      const type = await getRecordType(tx, input.type)
      if (!type || type.orphan) throw createError({ statusCode: 404, statusMessage: `Unknown record type: ${input.type}` })
      const current = (await getRecordTypeFields(tx, input.type)).find(f => f.key === input.field && !f.orphan)
      if (!current) throw createError({ statusCode: 404, statusMessage: `${input.type} has no field ${input.field}` })
      const options = input.options
        ? {
            ...(current.options ?? {}),
            ...Object.fromEntries(Object.entries(input.options).map(([key, patch]) => [key, { ...current.options?.[key], ...patch } as RecordsFieldOption]))
          }
        : undefined
      const field = await updateField(tx, tenant, input.type, input.field, {
        ...(input.label ? { label: input.label } : {}),
        ...(input.searchable !== undefined ? { searchable: input.searchable } : {}),
        ...(options ? { options } : {}),
        ...(input.optionOrder ? { optionOrder: input.optionOrder } : {}),
        ...(input.reverse ? { reverse: input.reverse } : {}),
        ...(input.selfService !== undefined ? { selfService: input.selfService } : {})
      })
      return text(`Updated ${field.label}.`, {
        field: {
          key: field.key,
          label: field.label,
          kind: field.kind,
          ...pairOf(field),
          searchable: field.searchable ?? false,
          options: field.options ? Object.fromEntries(Object.entries(field.options).filter(([, o]) => !o.deleted).map(([k, o]) => [k, o.label])) : undefined
        }
      })
    })
  }
})

export const updateRecordTypeTool = defineMcpTool({
  name: 'records_update_type',
  title: 'Update Record Type',
  description: 'Rename a record type, change its icon, or set which date field says when its records are due. A type with a due date gets Reminder and Repeat fields (see records_list_types → dueField).',
  appId: 'records',
  scope: 'records.schema.manage',
  input: z.object({
    org: orgInput,
    type: typeInput,
    label: z.string().trim().min(1).max(80).optional().describe('Plural label, e.g. "Events".'),
    labelSingular: z.string().trim().min(1).max(80).optional(),
    icon: z.string().max(80).optional().describe('A Lucide icon name, e.g. "i-lucide-calendar".'),
    dueField: z.string().max(41).nullable().optional().describe('Key of a date or date-and-time field holding when a record is due; null removes the due date.')
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, 'records.schema.manage', async (tx, tenant) => {
      const type = await updateRecordType(tx, tenant, input.type, {
        ...(input.label ? { label: input.label } : {}),
        ...(input.labelSingular ? { labelSingular: input.labelSingular } : {}),
        ...(input.icon ? { icon: input.icon } : {}),
        ...(input.dueField !== undefined ? { dueField: input.dueField } : {})
      })
      return text(`Updated ${type.label}.`, {
        type: { key: type.key, label: type.label, labelSingular: type.labelSingular, icon: type.icon ?? null, dueField: type.dueField ?? null }
      })
    })
  }
})

export const recordsMcpTools = [
  listRecordTypesTool,
  searchRecordsTool,
  getRecordTool,
  listTimelineTool,
  createRecordTool,
  updateRecordTool,
  closeRecordTool,
  createRecordsTool,
  updateRecordsTool,
  closeRecordsTool,
  addCommentTool,
  updateCommentTool,
  deleteCommentTool,
  beginImageUploadTool,
  completeImageUploadTool,
  beginAttachmentUploadTool,
  completeAttachmentUploadTool,
  createRecordTypeTool,
  addFieldTool,
  updateFieldTool,
  updateRecordTypeTool
]
