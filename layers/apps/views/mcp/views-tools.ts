// MCP tools for views: list and create views, add and change their tabs
// (board, table or list), set the view's or a tab's filter, read a tab by
// column, order the columns of field-grouped tabs, add or create records on a
// hand-picked view, move cards, manage and fill in the view's own fields, and
// arrange the landing page's folders.
// Registered by modules/views-mcp.ts only when the MCP layer is loaded.
//
// Every tool takes an optional `org` slug and runs inside
// `withOrgPermission` under the `views.use` scope. View access is the same
// matrix the HTTP routes apply; record reads and writes inside a view are
// still the records kernel's answer (a field-grouped move edits the record,
// so it needs update access to it).
import { z } from 'zod'
import { createError } from 'h3'
import { sql } from 'kysely'
import type { Transaction } from 'kysely'
import { defineMcpTool, mcpError, type McpToolContext } from '#mcp-layer'
import { withOrgPermission, type TenantContext } from '#tenant/server'
import type { Database } from '#core/server/database/schema'
import { holdRecordsSettings, RECORDS_SHARE_CONFIRMATION } from '#records/server'
import { isRecordsPersonRef, recordsPersonRef, recordsPersonRefId } from '#records'
import {
  createView,
  insertTab,
  listViews,
  requireTab,
  requireView,
  sanitizeViewDefinition,
  toTabDetail,
  VIEWS_CARD_COLORS,
  VIEWS_COLOR_RULE_CAP,
  VIEWS_LAYOUTS,
  type ViewDefinition,
  type ViewRow,
  type ViewTabDefinition,
  type ViewTabRow
} from '../server/utils/views'
import { updateTab } from '../server/utils/tabs'
import { setRecordTab, withRecordTab } from '../server/utils/record-tabs'
import { builtInOf, isBuiltInViewId, listBuiltInViews } from '../server/utils/builtin-views'
import { getViewRecords, requireRecordsReadScope, requireRecordsWriteScope, type ViewRecords } from '../server/utils/view-records'
import { addViewsCard, assertInView, createViewsCard, dragMode, moveViewsCard } from '../server/utils/placements'
import { readColumnOrder, setViewColumnOrder, VIEWS_COLUMN_ORDER_MAX } from '../server/utils/column-order'
import { viewsOrderColumns } from '../app/utils/views-column-order'
import {
  arrangeList,
  createFolder,
  deleteFolder,
  listFolders,
  renameFolder,
  setViewFolder,
  viewsFolderNameSchema
} from '../server/utils/folders'
import {
  addViewField,
  deleteViewField,
  readViewValues,
  setViewValues,
  updateViewField,
  VIEW_FIELD_KINDS,
  viewFieldsOf,
  viewFieldsWithType
} from '../server/utils/view-fields'

type Tx = Transaction<Database>

const orgInput = z.string().min(1).max(64).optional()
  .describe('Org slug to operate in. Defaults to the X-Active-Org header sent by the client.')

const viewIdInput = z.union([z.string().uuid(), z.string().regex(/^builtin\.[A-Za-z0-9.-]{1,140}$/)])
  .describe('View id, from views_list. What sits under a record (a task\'s subtasks, a deliverable\'s tasks) is the view `builtin.subtasks.<record id>`: its first tab is a board of the records directly under it, its second lists everything under it.')
const folderIdInput = z.string().uuid().describe('Folder id, from views_list.')
const tabIdInput = z.string().uuid().optional().describe('Tab id, from views_list or views_get_board. Defaults to the view\'s first tab.')

const FILTER_OPS = [
  'is', 'is_not', 'any_of', 'none_of', 'all_of', 'contains', 'empty', 'not_empty',
  'before', 'after', 'on', 'between', 'past', 'today', 'this_week', 'next_days', 'eq', 'lt', 'gt', 'under'
] as const

const filterRule = z.object({
  field: z.string().min(1).max(80).describe('Field key (see records_list_types, and views_list_fields for the view\'s own), or name, status, created_at, updated_at, closed_at.'),
  op: z.union([z.enum(FILTER_OPS), z.string().min(1).max(40)])
    .describe('One of the ops listed on the filter, or an op a field lists under filterOps in records_list_types.'),
  value: z.unknown().optional().describe('One value; a list for any_of / none_of / all_of; [from, to] for between; a number of days for next_days; none for empty / not_empty / past / today / this_week; for an op from a field\'s filterOps, an object with one choice per param, e.g. { "purpose": "marketing", "status": "opt_in" }. "@me" in a people field means whoever is looking.')
}).strict()

const filterInnerGroup = z.object({
  match: z.enum(['all', 'any']),
  rules: z.array(filterRule).max(50)
}).strict()

const filterInput = z.object({
  match: z.enum(['all', 'any']).describe('"all" = every rule must match, "any" = at least one.'),
  rules: z.array(z.union([filterRule, filterInnerGroup])).max(50)
    .describe('Rules, and groups of rules one level deep, e.g. status is open AND (assignee is @me OR assignee is empty).')
}).strict()
  .describe('A filter. Ops by field kind: text contains/is/empty; dropdown is/is_not/any_of/none_of/empty; multi-select and tags any_of/all_of/none_of/empty; people is/any_of/none_of/empty; dates on/before/after/between/empty (YYYY-MM-DD), past/today/this_week, next_days (a number of days, today included); numbers eq/lt/gt/between/empty; checkbox is; connections any_of/none_of/empty (record ids); a field naming a record\'s parent (a task\'s parent, or its deliverable) also takes under (one record id: everything below that record, at any depth); fields with filterOps in records_list_types (an email or phone field\'s consent) also take those. Pass { match: "all", rules: [] } to clear it.')

const colorRulesInput = z.array(z.object({
  color: z.enum(VIEWS_CARD_COLORS),
  filter: filterInput
}).strict()).max(VIEWS_COLOR_RULE_CAP)
  .describe('Card color rules, in order: each card takes the color of the first rule whose filter it matches; cards matching none stay plain. Each filter needs at least one rule. "@me" in a people field colors each person\'s own cards for them. [] removes every rule.')

const shareInput = z.boolean().optional()
  .describe('Set true to assign someone who can\'t see the card yet, or to move an existing record under one other people can see; either shares it. Without it the call is refused and says who it would be shared with, so confirm with the user first.')

const layoutInput = z.enum(VIEWS_LAYOUTS).describe('kanban = a board of columns, list = rows with a done checkbox, table = a sortable grid, calendar = records on the days of a date field (pass dateField).')
const cardConnectionsInput = z.record(z.string().max(80), z.enum(['names', 'count', 'progress']))
  .describe('How connection fields among the card fields show: names (the default), count, or progress (how many of the linked records are done; on the field listing what sits under a record, it opens their board). Needs card fields: the tab\'s own, or cardFields passed here.')
const cardShowEmptyInput = z.array(z.string().max(80)).max(20)
  .describe('Boards: card fields that stay on the card when a record has no value, as a button that sets it from the card. Other card fields are left off a card while empty. Each must be one of the card fields: the tab\'s own, or cardFields passed here.')
const dateFieldInput = z.string().max(80).describe('Calendars only: the date field that places each record on a day (a date field, or created_at / updated_at / closed_at, when it was marked done).')
const endFieldInput = z.string().max(80).describe('Calendars only: a second date field; each record spans from dateField to it.')

function run<T>(
  ctx: McpToolContext,
  org: string | undefined,
  fn: (tx: Tx, tenant: TenantContext) => Promise<T>
): Promise<T> {
  return withOrgPermission(ctx.event, { appId: 'views', org }, 'views.use', fn)
}

function text(message: string, structured: Record<string, unknown>) {
  return { content: [{ type: 'text' as const, text: message }], structuredContent: structured }
}

function columnsFrom(labels: string[]): Array<{ key: string, label: string }> {
  const used = new Set<string>()
  return labels.map((label) => {
    let key = label.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60) || 'column'
    while (used.has(key)) key = `${key}-2`
    used.add(key)
    return { key, label }
  })
}

interface BoardColumn {
  key: string
  label: string
  cards: Array<{ id: string, name: string, values?: Record<string, unknown>, color?: string }>
}

// The tab's columns (board) or sections (list) with their cards, in the same
// shape the UI shows: custom columns from the definition (after a leading
// "No column" lane when the view isn't hand-picked), one column per grouping
// value with a leading "No value" column, in the view's column order, or a
// single unnamed section for an ungrouped list. Manual ranks order cards
// within a column.
async function boardColumns(tx: Tx, view: ViewRow, tab: ViewTabRow, records: ViewRecords): Promise<BoardColumn[]> {
  const def = tab.definition as ViewTabDefinition
  const rank = new Map(records.placements.filter(p => p.rank).map(p => [`${p.recordId}:${p.columnKey}`, p.rank!]))
  const ordered = (key: string, ids: string[]) => {
    const byId = new Map(records.items.map(i => [i.id, i]))
    return ids
      .map(id => byId.get(id)!)
      .sort((a, b) => {
        const ra = rank.get(`${a.id}:${key}`)
        const rb = rank.get(`${b.id}:${key}`)
        if (ra && rb) return ra < rb ? -1 : ra > rb ? 1 : 0
        return ra ? -1 : rb ? 1 : 0
      })
      .map(i => ({
        id: i.id,
        name: i.name,
        ...(i.viewValues ? { values: i.viewValues } : {}),
        ...(i.color ? { color: i.color } : {})
      }))
  }

  if (def.columns) {
    const columnOf = new Map(records.placements.map(p => [p.recordId, p.columnKey]))
    const picked = !!(view.definition as ViewDefinition).picked
    const lanes = picked ? def.columns : [{ key: '', label: 'No column' }, ...def.columns]
    const fallback = lanes[0]?.key
    const home = (id: string) => {
      const key = columnOf.get(id)
      return key !== undefined && lanes.some(c => c.key === key) ? key : fallback
    }
    return lanes.map(c => ({
      key: c.key,
      label: c.label,
      cards: ordered(c.key, records.items.filter(i => home(i.id) === c.key).map(i => i.id))
    }))
  }

  if (!def.groupField) {
    return [{ key: '', label: tab.name, cards: ordered('', records.items.map(i => i.id)) }]
  }

  const fields = await viewFieldsWithType(tx, view)
  const field = fields.find(f => f.key === def.groupField)
  const members = new Map<string, string[]>()
  for (const item of records.items) {
    const values = item.groupValues ?? []
    for (const key of values.length > 0 ? values : ['']) {
      members.set(key, [...(members.get(key) ?? []), item.id])
    }
  }
  const labels: Array<{ key: string, label: string }> = [{ key: '', label: `No ${field?.label.toLowerCase() ?? 'value'}` }]
  if (records.groupColumns) labels.push(...records.groupColumns)
  for (const [key, option] of Object.entries(field?.options ?? {})) {
    if (!option.deleted) labels.push({ key, label: option.label })
  }
  // A people field has no options: its columns are the people on the cards,
  // named and sorted by name as the board shows them.
  const names = field?.kind === 'user_select' ? await userNames(tx, [...members.keys()]) : null
  const rest = [...members.keys()].filter(key => key !== '' && !labels.some(l => l.key === key))
  if (names) rest.sort((a, b) => (names.get(a) ?? a).localeCompare(names.get(b) ?? b))
  for (const key of rest) {
    labels.push({ key, label: names ? names.get(key) ?? 'Unknown user' : key })
  }
  const positions = (await readColumnOrder(tx, view))[def.groupField]
  return viewsOrderColumns(labels, positions)
    .map(l => ({ key: l.key, label: l.label, cards: ordered(l.key, members.get(l.key) ?? []) }))
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// Names a people field's columns: users, and the contacts (`record:<id>`)
// the board's cards name, which anyone who sees the card may read.
async function userNames(tx: Tx, ids: string[]): Promise<Map<string, string>> {
  const userIds = ids.filter(id => UUID_RE.test(id))
  const personIds = ids.filter(isRecordsPersonRef).map(recordsPersonRefId).filter(id => UUID_RE.test(id))
  const names = new Map<string, string>()
  if (userIds.length > 0) {
    const rows = await tx.selectFrom('users').select(['id', 'display_name']).where('id', 'in', userIds).execute()
    for (const r of rows) names.set(r.id, r.display_name)
  }
  if (personIds.length > 0) {
    const rows = await tx.selectFrom('records_entries').select(['id', 'name']).where('id', 'in', personIds).execute()
    for (const r of rows) names.set(recordsPersonRef(r.id), `${r.name} (contact)`)
  }
  return names
}

async function groupFieldOf(tx: Tx, view: ViewRow, tab: ViewTabRow) {
  const def = tab.definition as ViewTabDefinition
  if (tab.layout === 'table' || tab.layout === 'calendar' || !def.groupField) return null
  const fields = await viewFieldsWithType(tx, view)
  return fields.find(f => f.key === def.groupField && !f.orphan) ?? null
}

async function touchView(tx: Tx, viewId: string): Promise<void> {
  await tx.updateTable('views_definitions').set({ updated_at: sql`now()` }).where('id', '=', viewId).execute()
}

export const listViewsTool = defineMcpTool({
  name: 'views_list',
  title: 'List Views',
  description: 'List the views you can open: built-in ones everyone has (such as My tasks, which nobody can change), your own, ones shared with you or your teams, and org-wide ones, with the record type each shows, its tabs (each tab is a board, list, table or calendar), and the folder it sits in and its position on the Views page. Also lists the org\'s folders with their positions. Folders and views outside folders share one order (lowest position first); views in a folder are ordered within it; views with no position follow by name.',
  appId: 'views',
  scope: 'views.use',
  readOnly: true,
  input: z.object({ org: orgInput }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, async (tx, tenant) => {
      const views = await listViews(tx, tenant)
      const tabs = views.length === 0
        ? []
        : await tx
            .selectFrom('views_tabs')
            .select(['id', 'view_id', 'name', 'layout'])
            .where('view_id', 'in', views.map(v => v.id))
            .orderBy('position', 'asc')
            .execute()
      const builtIns = await listBuiltInViews(tx, tenant)
      const folders = await listFolders(tx, tenant)
      const folderOf = (id: string | null) => folders.find(f => f.id === id)
      return text(`${views.length + builtIns.length} view(s), ${folders.length} folder(s)`, {
        folders: folders.map(f => ({ id: f.id, name: f.name, position: f.position })),
        views: [
          ...builtIns.map(b => ({
            id: b.id,
            name: b.view.name,
            recordType: b.view.record_type_key,
            builtIn: true,
            access: 'view',
            tabs: b.tabs.map(t => ({ id: t.id, name: t.name, layout: t.layout }))
          })),
          ...views.map(v => ({
            id: v.id,
            name: v.name,
            recordType: v.recordTypeKey,
            visibility: v.visibility,
            access: v.accessLevel,
            owner: v.ownerName,
            folder: v.visibility !== 'private' && folderOf(v.folderId) ? { id: v.folderId, name: folderOf(v.folderId)!.name } : null,
            position: v.visibility !== 'private' ? v.listPosition : null,
            tabs: tabs.filter(t => t.view_id === v.id).map(t => ({ id: t.id, name: t.name, layout: t.layout }))
          }))
        ]
      })
    })
  }
})

export const createViewTool = defineMcpTool({
  name: 'views_create',
  title: 'Create View',
  description: 'Create a view over one record type (see records_list_types) with its first tab. A board groups cards by a field — a dropdown, multi-select, tags, people or connection field (pass groupField) — or has its own columns that you add records to (pass columns; the view then holds only records you add). A list can group into sections by the same kinds of field. A filter here is the view\'s base filter, which every tab narrows further. New views are private; set visibility to "org" to show it to everyone. A view open to everyone can go in a folder on the Views page (needs the views.pin permission).',
  appId: 'views',
  scope: 'views.use',
  input: z.object({
    org: orgInput,
    name: z.string().trim().min(1).max(120),
    recordType: z.string().min(1).max(80).describe('Record type key, e.g. "task".'),
    layout: layoutInput,
    tabName: z.string().trim().max(80).optional().describe('The first tab\'s name; defaults to Board, List or Table.'),
    groupField: z.string().max(80).optional().describe('Boards and lists: the field whose values make the columns or sections.'),
    columns: z.array(z.string().trim().min(1).max(80)).min(1).max(50).optional().describe('Boards only: column names for a board with its own columns.'),
    cardFields: z.array(z.string().max(80)).max(20).optional().describe('Fields shown on each card, list row or as table columns; defaults to the type\'s card layout.'),
    cardConnections: cardConnectionsInput.optional(),
    cardShowEmpty: cardShowEmptyInput.optional(),
    dateField: dateFieldInput.optional(),
    endField: endFieldInput.optional(),
    filter: filterInput.optional(),
    visibility: z.enum(['private', 'org']).optional(),
    folder: folderIdInput.optional()
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, async (tx, tenant) => {
      const tabDefinition: Record<string, unknown> = {}
      if (input.groupField) tabDefinition.groupField = input.groupField
      if (input.columns) tabDefinition.columns = columnsFrom(input.columns)
      if (input.cardFields) tabDefinition.cardFields = input.cardFields
      if (input.cardConnections) tabDefinition.cardConnections = input.cardConnections
      if (input.cardShowEmpty) tabDefinition.cardShowEmpty = input.cardShowEmpty
      if (input.dateField) tabDefinition.dateField = input.dateField
      if (input.endField) tabDefinition.endField = input.endField
      const definition: Record<string, unknown> = {}
      if (input.filter) definition.filter = input.filter
      if (input.columns) definition.picked = true
      const view = await createView(tx, tenant, {
        name: input.name,
        recordTypeKey: input.recordType,
        visibility: input.visibility,
        definition,
        tab: { name: input.tabName, layout: input.layout, definition: tabDefinition }
      })
      if (input.folder) await setViewFolder(tx, tenant, view.id, input.folder)
      return text(`Created view ${view.name}.`, {
        view: { id: view.id, name: view.name, recordType: view.recordTypeKey, folder: input.folder ?? null, definition: view.definition, tabs: view.tabs }
      })
    })
  }
})

export const addTabTool = defineMcpTool({
  name: 'views_add_tab',
  title: 'Add Tab',
  description: 'Add a tab to a view: another way of looking at the same records, e.g. "My open tasks" as a list filtered to status open and assignee @me, next to a board by status. The tab\'s filter narrows the view\'s base filter. Needs edit access to the view.',
  appId: 'views',
  scope: 'views.use',
  input: z.object({
    org: orgInput,
    view: viewIdInput,
    name: z.string().trim().min(1).max(80),
    layout: layoutInput,
    groupField: z.string().max(80).optional().describe('Boards and lists: the field whose values make the columns or sections.'),
    columns: z.array(z.string().trim().min(1).max(80)).max(50).optional().describe('Boards only, instead of groupField: the board\'s own columns. Moving a card between them never changes the record. In a view that shows every matching record, cards start in a "No column" lane (key ""), and [] gives a board with just that lane; a view of hand-picked records needs at least one column.'),
    cardFields: z.array(z.string().max(80)).max(20).optional(),
    cardConnections: cardConnectionsInput.optional(),
    cardShowEmpty: cardShowEmptyInput.optional(),
    dateField: dateFieldInput.optional(),
    endField: endFieldInput.optional(),
    sort: z.object({ field: z.string().max(80), dir: z.enum(['asc', 'desc']) }).strict().optional(),
    filter: filterInput.optional()
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, async (tx, tenant) => {
      const { view } = await requireView(tx, tenant, input.view, 'edit')
      const definition: Record<string, unknown> = {}
      if (input.groupField) definition.groupField = input.groupField
      if (input.columns) definition.columns = columnsFrom(input.columns)
      if (input.cardFields) definition.cardFields = input.cardFields
      if (input.cardConnections) definition.cardConnections = input.cardConnections
      if (input.cardShowEmpty) definition.cardShowEmpty = input.cardShowEmpty
      if (input.dateField) definition.dateField = input.dateField
      if (input.endField) definition.endField = input.endField
      if (input.sort) definition.sort = input.sort
      if (input.filter) definition.filter = input.filter
      const tab = await insertTab(tx, view, { name: input.name, layout: input.layout, definition })
      await touchView(tx, view.id)
      return text(`Added tab ${tab.name}.`, { view: view.id, tab: toTabDetail(tab) })
    })
  }
})

export const updateTabTool = defineMcpTool({
  name: 'views_update_tab',
  title: 'Update Tab',
  description: 'Rename a tab, switch its layout, or change its grouping, date fields, card fields, how connection card fields show, which card fields stay on the card when empty, or sort. Only the fields you pass change. Use views_set_filter for filters. Needs edit access to the view.',
  appId: 'views',
  scope: 'views.use',
  input: z.object({
    org: orgInput,
    view: viewIdInput,
    tab: z.string().uuid().describe('Tab id, from views_list.'),
    name: z.string().trim().min(1).max(80).optional(),
    layout: layoutInput.optional(),
    groupField: z.string().max(80).nullable().optional().describe('null removes the grouping (lists only).'),
    cardFields: z.array(z.string().max(80)).max(20).nullable().optional().describe('null goes back to the type\'s card layout.'),
    cardConnections: cardConnectionsInput.nullable().optional().describe('How connection fields among the card fields show: names (the default), count, or progress (how many of the linked records are done; on the field listing what sits under a record, it opens their board). Needs card fields: the tab\'s own, or cardFields passed here. null shows them all as names.'),
    cardShowEmpty: cardShowEmptyInput.nullable().optional().describe('Boards: card fields that stay on the card when a record has no value, as a button that sets it from the card. Each must be one of the card fields: the tab\'s own, or cardFields passed here. null leaves every empty field off the cards.'),
    dateField: dateFieldInput.optional(),
    endField: endFieldInput.nullable().optional().describe('null removes the end date (calendars only).'),
    sort: z.object({ field: z.string().max(80), dir: z.enum(['asc', 'desc']) }).strict().nullable().optional()
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, async (tx, tenant) => {
      const { view } = await requireView(tx, tenant, input.view, 'edit')
      const tab = await requireTab(tx, view, input.tab)
      const layout = input.layout ?? tab.layout
      const definition: ViewTabDefinition = { ...(tab.definition as ViewTabDefinition) }
      if (layout !== 'kanban') delete definition.columns
      if (layout === 'table' || layout === 'calendar') delete definition.groupField
      if (layout !== 'calendar') {
        delete definition.dateField
        delete definition.endField
      }
      if (input.dateField !== undefined) definition.dateField = input.dateField
      if (input.endField !== undefined) {
        if (input.endField === null) delete definition.endField
        else definition.endField = input.endField
      }
      if (input.groupField !== undefined) {
        if (input.groupField === null) delete definition.groupField
        else definition.groupField = input.groupField
      }
      if (input.cardFields !== undefined) {
        delete definition.cardConnections
        if (input.cardFields === null) delete definition.cardFields
        else definition.cardFields = input.cardFields
        const kept = (definition.cardShowEmpty ?? []).filter(key => definition.cardFields?.includes(key))
        if (kept.length > 0) definition.cardShowEmpty = kept
        else delete definition.cardShowEmpty
      }
      if (input.cardConnections !== undefined) {
        if (input.cardConnections === null) delete definition.cardConnections
        else definition.cardConnections = input.cardConnections
      }
      if (input.cardShowEmpty !== undefined) {
        if (input.cardShowEmpty === null) delete definition.cardShowEmpty
        else definition.cardShowEmpty = input.cardShowEmpty
      }
      if (input.sort !== undefined) {
        if (input.sort === null) delete definition.sort
        else definition.sort = input.sort
      }
      const updated = await updateTab(tx, view, tab.id, { name: input.name, layout, definition })
      return text(`Updated tab ${updated.name}.`, { view: view.id, tab: toTabDetail(updated) })
    })
  }
})

export const setFilterTool = defineMcpTool({
  name: 'views_set_filter',
  title: 'Set Filter',
  description: 'Replace a filter: the view\'s base filter (no tab), which every tab narrows, or one tab\'s own filter. The base filter needs owner access to the view; a tab\'s filter needs edit access.',
  appId: 'views',
  scope: 'views.use',
  input: z.object({
    org: orgInput,
    view: viewIdInput,
    tab: z.string().uuid().optional().describe('Tab id; leave out to set the view\'s base filter.'),
    filter: filterInput
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, async (tx, tenant) => {
      const { view } = await requireView(tx, tenant, input.view, input.tab ? 'edit' : 'owner')
      if (input.tab) {
        const tab = await requireTab(tx, view, input.tab)
        const definition = { ...(tab.definition as ViewTabDefinition), filter: input.filter }
        const updated = await updateTab(tx, view, tab.id, { definition })
        return text(`Set the filter of tab ${updated.name}.`, { view: view.id, tab: toTabDetail(updated) })
      }
      const current = view.definition as ViewDefinition
      const definition = await sanitizeViewDefinition(tx, view.record_type_key, {
        filter: input.filter,
        ...(current.picked ? { picked: true } : {}),
        ...(current.fields ? { fields: current.fields } : {})
      })
      await tx
        .updateTable('views_definitions')
        .set({ definition: sql`${JSON.stringify(definition)}::text::jsonb`, updated_at: sql`now()` })
        .where('id', '=', view.id)
        .execute()
      return text(`Set the base filter of ${view.name}.`, { view: view.id, definition })
    })
  }
})

export const setColorsTool = defineMcpTool({
  name: 'views_set_colors',
  title: 'Set Card Colors',
  description: 'Replace a tab\'s card color rules, which color its cards on every layout (board cards, list and table rows, calendar entries) for everyone who opens it. views_get_board shows each card\'s color. Needs edit access to the view; on the board of what sits under a record (builtin.subtasks.<id>) the rules are that record\'s and need edit access to it.',
  appId: 'views',
  scope: 'views.use',
  input: z.object({
    org: orgInput,
    view: viewIdInput,
    tab: z.string().uuid().describe('Tab id, from views_list.'),
    colors: colorRulesInput
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, async (tx, tenant) => {
      if (isBuiltInViewId(input.view)) {
        const { view } = await requireView(tx, tenant, input.view, 'view')
        if (builtInOf(view)?.recordId) {
          const tab = await requireTab(tx, view, input.tab)
          const choices = await setRecordTab(tx, tenant, view, tab, { colors: input.colors })
          return text(`Set the card colors of tab ${tab.name}.`, { view: input.view, tab: tab.id, colors: choices.colors ?? [] })
        }
      }
      const { view } = await requireView(tx, tenant, input.view, 'edit')
      const tab = await requireTab(tx, view, input.tab)
      const definition = { ...(tab.definition as ViewTabDefinition), colors: input.colors }
      const updated = await updateTab(tx, view, tab.id, { definition })
      return text(`Set the card colors of tab ${updated.name}.`, { view: view.id, tab: toTabDetail(updated) })
    })
  }
})

export const getBoardTool = defineMcpTool({
  name: 'views_get_board',
  title: 'Get Tab',
  description: 'Read one tab of a view: a board or list column by column (column keys, labels, and the cards in each, in order), a table\'s rows, or a calendar\'s dated records with their dates. Use the column keys with views_move_card; a calendar record moves to another day by changing its date field (records_update).',
  appId: 'views',
  scope: 'views.use',
  readOnly: true,
  input: z.object({ org: orgInput, view: viewIdInput, tab: tabIdInput }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, async (tx, tenant) => {
      requireRecordsReadScope(tenant)
      holdRecordsSettings(tx)
      const { view } = await requireView(tx, tenant, input.view, 'view')
      const tab = await withRecordTab(tx, view, await requireTab(tx, view, input.tab))
      const def = tab.definition as ViewTabDefinition
      const groupField = await groupFieldOf(tx, view, tab)
      if (tab.layout !== 'table' && def.groupField && !groupField) {
        throw createError({ statusCode: 409, statusMessage: 'This tab\'s grouping field no longer exists.' })
      }
      const records = await getViewRecords(tx, tenant, view, tab, groupField, { limit: 100 })
      const tabInfo = { id: tab.id, name: tab.name, layout: tab.layout }
      if (tab.layout === 'calendar') {
        const valueOf = (i: typeof records.items[number], key: string | undefined) => {
          if (!key) return undefined
          if (key === 'created_at') return i.createdAt
          if (key === 'updated_at') return i.updatedAt
          if (key === 'closed_at') return i.closedAt
          return (i.viewValues?.[key] ?? (i.data as Record<string, unknown>)[key]) ?? null
        }
        return text(`${records.items.length} of ${records.total} dated record(s)`, {
          view: { id: input.view, name: view.name },
          tab: tabInfo,
          dateField: def.dateField,
          endField: def.endField ?? null,
          records: records.items.map(i => ({
            id: i.id,
            name: i.name,
            status: i.status,
            date: valueOf(i, def.dateField),
            ...(def.endField ? { end: valueOf(i, def.endField) } : {}),
            ...(i.color ? { color: i.color } : {})
          })),
          truncated: records.truncated,
          unscheduled: records.unscheduled?.total ?? 0
        })
      }
      if (tab.layout === 'table') {
        return text(`${records.items.length} of ${records.total} row(s)`, {
          view: { id: input.view, name: view.name },
          tab: tabInfo,
          rows: records.items.map(i => ({ id: i.id, name: i.name, status: i.status, ...(i.viewValues ? { values: i.viewValues } : {}), ...(i.color ? { color: i.color } : {}) })),
          total: records.total
        })
      }
      if (records.tooMany) {
        return text(`This board has ${records.total} cards, more than a board shows. Narrow it with a filter (views_set_filter) or read it as a table.`, {
          view: { id: input.view, name: view.name },
          tab: tabInfo,
          total: records.total,
          tooMany: true
        })
      }
      const columns = await boardColumns(tx, view, tab, records)
      return text(`${columns.length} column(s)`, {
        view: { id: input.view, name: view.name },
        tab: tabInfo,
        dragMode: groupField ? dragMode(groupField) : 'move',
        columns,
        truncated: records.truncated
      })
    })
  }
})

export const setColumnOrderTool = defineMcpTool({
  name: 'views_set_column_order',
  title: 'Set Column Order',
  description: 'Set the order of the columns of a board, or the sections of a list, grouped by a field. The order belongs to the view: every tab of it grouped by the same field follows it, and other views keep their own. Pass the column keys from views_get_board in the order wanted; columns left out follow them in their usual order, and the "No value" column stays first. Needs edit access to the view; on the board of what sits under a record, edit access to that record.',
  appId: 'views',
  scope: 'views.use',
  input: z.object({
    org: orgInput,
    view: viewIdInput,
    tab: z.string().uuid().describe('A tab grouped by the field whose columns to order, from views_list or views_get_board.'),
    columns: z.array(z.string().max(80)).max(VIEWS_COLUMN_ORDER_MAX).describe('Column keys in the order wanted. [] goes back to the usual order.')
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, async (tx, tenant) => {
      const { view, access } = await requireView(tx, tenant, input.view, 'view')
      const tab = await requireTab(tx, view, input.tab)
      const groupField = await groupFieldOf(tx, view, tab)
      if (!groupField) {
        throw createError({ statusCode: 400, statusMessage: 'This tab isn\'t grouped by a field.' })
      }
      const positions = await setViewColumnOrder(tx, tenant, view, access, groupField.key, input.columns)
      if (!builtInOf(view)) await touchView(tx, view.id)
      const order = Object.entries(positions).sort(([, a], [, b]) => a < b ? -1 : a > b ? 1 : 0).map(([key]) => key)
      return text(`Set the column order for ${groupField.label}.`, { view: input.view, field: groupField.key, columns: order })
    })
  }
})

export const addCardTool = defineMcpTool({
  name: 'views_add_card',
  title: 'Add Card',
  description: 'Add an existing record to a view of hand-picked records (one made with its own columns). Pass a tab and column to put it in a column of a board with its own columns; it otherwise lands in the first column. Views that show every matching record need the record changed instead (records_update).',
  appId: 'views',
  scope: 'views.use',
  input: z.object({
    org: orgInput,
    view: viewIdInput,
    record: z.string().uuid().describe('Record id, from records_search.'),
    tab: tabIdInput,
    column: z.string().max(80).optional().describe('Column key, from views_get_board.')
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, async (tx, tenant) => {
      const { view } = await requireView(tx, tenant, input.view, 'edit')
      const placement = input.tab || input.column
        ? { tab: await requireTab(tx, view, input.tab), columnKey: input.column }
        : null
      await addViewsCard(tx, tenant, view, input.record, placement)
      return text('Card added.', { view: view.id, record: input.record, column: input.column ?? null })
    })
  }
})

export const moveCardTool = defineMcpTool({
  name: 'views_move_card',
  title: 'Move Card',
  description: 'Move a card to another column of a board or section of a list, at the end. On a tab grouped by a field this changes the record: dropdown and people fields move to the new value; multi-select, tags and connection fields add it and keep the old one (dragMode in views_get_board says which). On a board with its own columns only the card\'s place changes.',
  appId: 'views',
  scope: 'views.use',
  input: z.object({
    org: orgInput,
    view: viewIdInput,
    tab: tabIdInput,
    record: z.string().uuid(),
    fromColumn: z.string().max(80).describe('The column the card is in now ("" for "No value" or "No column").'),
    toColumn: z.string().max(80).describe('The column to move it to ("" for "No value" or "No column").'),
    share: shareInput
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, async (tx, tenant) => {
      const { view, access } = await requireView(tx, tenant, input.view, 'view')
      const tab = await requireTab(tx, view, input.tab)
      const groupField = await groupFieldOf(tx, view, tab)
      const records = await getViewRecords(tx, tenant, view, tab, groupField, {})
      const columns = await boardColumns(tx, view, tab, records)
      const target = columns.find(c => c.key === input.toColumn)
      const order = [...(target?.cards.map(c => c.id) ?? []).filter(id => id !== input.record), input.record]
      await moveViewsCard(tx, tenant, view, access, tab, {
        recordId: input.record,
        fromColumn: input.fromColumn,
        toColumn: input.toColumn,
        columnOrder: order,
        confirmShare: input.share
      })
      return text('Card moved.', { view: input.view, tab: tab.id, record: input.record, toColumn: input.toColumn })
    })
  }
})

const MOVE_MAX = 100

type Outcome<R> = { ok: true, value: R } | { ok: false, error: unknown }

// Each item runs in its own savepoint, so one that fails rolls back alone.
async function eachInSavepoint<I, R>(tx: Tx, items: I[], fn: (item: I) => Promise<R>): Promise<Outcome<R>[]> {
  const out: Outcome<R>[] = []
  for (const item of items) {
    await sql`savepoint views_bulk_item`.execute(tx)
    try {
      const value = await fn(item)
      await sql`release savepoint views_bulk_item`.execute(tx)
      out.push({ ok: true, value })
    } catch (error) {
      await sql`rollback to savepoint views_bulk_item`.execute(tx)
      out.push({ ok: false, error })
    }
  }
  return out
}

function errorText(error: unknown): string {
  return mcpError(error).content.map(c => c.text).join(' ')
}

export const moveCardsTool = defineMcpTool({
  name: 'views_move_cards',
  title: 'Move Cards',
  description: `Move several cards to one column of a board (or section of a list), at the end, in the order given. Use it instead of repeated views_move_card calls; the rules are the same. Each card is { record, fromColumn }. Cards move in order and are reported one by one: one that fails comes back with status "error" and the rest still move. If any move would share a record with someone who can't see it yet, nothing moves and the call says who; confirm with the user, then resend with share: true. Up to ${MOVE_MAX} cards per call.`,
  appId: 'views',
  scope: 'views.use',
  input: z.object({
    org: orgInput,
    view: viewIdInput,
    tab: tabIdInput,
    toColumn: z.string().max(80).describe('The column to move them to ("" for "No value" or "No column").'),
    cards: z.array(z.object({
      record: z.string().uuid(),
      fromColumn: z.string().max(80).describe('The column the card is in now ("" for "No value" or "No column").')
    }).strict()).min(1).max(MOVE_MAX),
    share: shareInput
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, async (tx, tenant) => {
      const { view, access } = await requireView(tx, tenant, input.view, 'view')
      const tab = await requireTab(tx, view, input.tab)
      const groupField = await groupFieldOf(tx, view, tab)
      const records = await getViewRecords(tx, tenant, view, tab, groupField, {})
      const target = (await boardColumns(tx, view, tab, records)).find(c => c.key === input.toColumn)
      const cards = input.cards.filter((c, i, all) => all.findIndex(o => o.record === c.record) === i)
      const moving = new Set(cards.map(c => c.record))
      const order = (target?.cards.map(c => c.id) ?? []).filter(id => !moving.has(id))

      const outcomes = await eachInSavepoint(tx, cards, async (card) => {
        await moveViewsCard(tx, tenant, view, access, tab, {
          recordId: card.record,
          fromColumn: card.fromColumn,
          toColumn: input.toColumn,
          columnOrder: [...order, card.record],
          confirmShare: input.share
        })
        order.push(card.record)
      })

      const refused = outcomes.flatMap((o, i) =>
        !o.ok && (o.error as { data?: { code?: string } } | null)?.data?.code === RECORDS_SHARE_CONFIRMATION
          ? [`${cards[i]!.record}: ${errorText(o.error)}`]
          : [])
      if (refused.length > 0) {
        throw createError({
          statusCode: 409,
          statusMessage: `Nothing was moved: ${refused.length} of these would share a record with people who can't see it yet. Confirm with the user, then resend with share: true. ${refused.join(' ')}`
        })
      }

      const results = outcomes.map((o, i) => o.ok
        ? { record: cards[i]!.record, status: 'moved' as const }
        : { record: cards[i]!.record, status: 'error' as const, error: errorText(o.error) })
      const failures = results.flatMap(r => r.status === 'error' ? [`${r.record}: ${r.error}`] : [])
      const into = target ? ` to ${target.label}` : ''
      const summary = `Moved ${results.length - failures.length} of ${results.length}${into}.`
        + (failures.length > 0 ? ` ${failures.length} failed: ${failures.join('; ')}` : '')
      return text(summary, { view: input.view, tab: tab.id, toColumn: input.toColumn, results })
    })
  }
})

export const createCardTool = defineMcpTool({
  name: 'views_create_card',
  title: 'Create Card',
  description: 'Create a record as one of a hand-picked view\'s own cards (a view made with its own columns), with values for the record\'s fields (`fields`, name required) and for the view\'s own fields (`values`, keys from views_list_fields). Pass a tab and column to land it in a column. Needs edit access to the view and create access to the record type.',
  appId: 'views',
  scope: 'views.use',
  input: z.object({
    org: orgInput,
    view: viewIdInput,
    fields: z.record(z.string(), z.unknown()).describe('The record\'s field values; fields.name is required.'),
    values: z.record(z.string(), z.unknown()).optional().describe('Values of the view\'s own fields.'),
    tab: tabIdInput,
    column: z.string().max(80).optional().describe('Column key, from views_get_board.'),
    share: shareInput
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, async (tx, tenant) => {
      const { view } = await requireView(tx, tenant, input.view, 'edit')
      const placement = input.tab || input.column
        ? { tab: await requireTab(tx, view, input.tab), columnKey: input.column }
        : null
      const card = await createViewsCard(tx, tenant, view, input.fields, placement, {
        viewValues: input.values,
        sharing: input.share ? 'confirmed' : 'ask'
      })
      return text('Card created.', { view: view.id, record: card.id })
    })
  }
})

const fieldOptionsInput = z.array(z.string().trim().min(1).max(80)).min(1).max(50)
  .describe('Dropdown and multi-select fields: the choices, in order.')

function optionsFrom(labels: string[]): Record<string, { label: string }> {
  return Object.fromEntries(columnsFrom(labels).map(c => [c.key, { label: c.label }]))
}

export const listFieldsTool = defineMcpTool({
  name: 'views_list_fields',
  title: 'List View Fields',
  description: 'List a view\'s own fields: fields that belong to the view rather than the record type, with values shared by everyone who opens the view. Filters, sorts, grouping and card fields use their keys like any field.',
  appId: 'views',
  scope: 'views.use',
  readOnly: true,
  input: z.object({ org: orgInput, view: viewIdInput }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, async (tx, tenant) => {
      const { view } = await requireView(tx, tenant, input.view, 'view')
      const fields = viewFieldsOf(view)
      return text(`${fields.length} field(s)`, { view: input.view, fields })
    })
  }
})

export const addFieldTool = defineMcpTool({
  name: 'views_add_field',
  title: 'Add View Field',
  description: 'Add a field of the view\'s own, e.g. "Oven temp" (number) or "Rating" (dropdown) on a pizza board, when the record type lacks it and only this view needs it. A people field here only records who\'s involved; it never shares a card. Only the view\'s owner adds fields.',
  appId: 'views',
  scope: 'views.use',
  input: z.object({
    org: orgInput,
    view: viewIdInput,
    label: z.string().trim().min(1).max(80),
    kind: z.enum(VIEW_FIELD_KINDS).describe('text, textarea, number, boolean, date, key_select (dropdown), multi_select, tags, link, user_select (people), attachments (files).'),
    options: fieldOptionsInput.optional(),
    multiple: z.boolean().optional().describe('People fields: several people.')
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, async (tx, tenant) => {
      const { view } = await requireView(tx, tenant, input.view, 'owner')
      const { field } = await addViewField(tx, view, {
        label: input.label,
        kind: input.kind,
        options: input.options ? optionsFrom(input.options) : undefined,
        multiple: input.multiple
      })
      return text(`Added field ${field.label} (${field.key}).`, { view: view.id, field })
    })
  }
})

export const updateFieldTool = defineMcpTool({
  name: 'views_update_field',
  title: 'Update View Field',
  description: 'Rename one of the view\'s own fields or replace its choices. Its kind and key don\'t change. Only the view\'s owner changes fields.',
  appId: 'views',
  scope: 'views.use',
  input: z.object({
    org: orgInput,
    view: viewIdInput,
    field: z.string().max(80).describe('Field key, from views_list_fields.'),
    label: z.string().trim().min(1).max(80).optional(),
    options: fieldOptionsInput.optional()
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, async (tx, tenant) => {
      const { view } = await requireView(tx, tenant, input.view, 'owner')
      const current = viewFieldsOf(view).find(f => f.key === input.field)
      let options: Record<string, { label: string }> | undefined
      if (input.options) {
        // Choices whose label is unchanged keep their key, so stored values still match.
        const byLabel = new Map(Object.entries(current?.options ?? {}).map(([key, o]) => [o.label, key]))
        const fresh = optionsFrom(input.options)
        options = {}
        for (const [key, o] of Object.entries(fresh)) options[byLabel.get(o.label) ?? key] = o
      }
      const updated = await updateViewField(tx, view, input.field, { label: input.label, options })
      return text('Field updated.', { view: view.id, fields: viewFieldsOf(updated) })
    })
  }
})

export const deleteFieldTool = defineMcpTool({
  name: 'views_delete_field',
  title: 'Delete View Field',
  description: 'Delete one of the view\'s own fields with every value filled in on it. Only the view\'s owner deletes fields; confirm with the user first.',
  appId: 'views',
  scope: 'views.use',
  input: z.object({
    org: orgInput,
    view: viewIdInput,
    field: z.string().max(80).describe('Field key, from views_list_fields.')
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, async (tx, tenant) => {
      const { view } = await requireView(tx, tenant, input.view, 'owner')
      const updated = await deleteViewField(tx, view, input.field)
      return text('Field deleted.', { view: view.id, fields: viewFieldsOf(updated) })
    })
  }
})

export const setValuesTool = defineMcpTool({
  name: 'views_set_values',
  title: 'Set View Values',
  description: 'Fill in the view\'s own fields on one of its cards: { <fieldKey>: value }, null to clear. Dropdowns take a choice key, multi-selects and tags a list, people a user id (or a list), links a list of URLs. Files are added in the app. Needs edit access to the view.',
  appId: 'views',
  scope: 'views.use',
  input: z.object({
    org: orgInput,
    view: viewIdInput,
    record: z.string().uuid().describe('Record id of a card on the view.'),
    values: z.record(z.string(), z.unknown())
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, async (tx, tenant) => {
      requireRecordsWriteScope(tenant)
      const { view } = await requireView(tx, tenant, input.view, 'edit')
      await assertInView(tx, tenant, view, input.record)
      await setViewValues(tx, tenant, view, input.record, input.values)
      const values = (await readViewValues(tx, view, [input.record])).get(input.record) ?? {}
      return text('Values saved.', { view: view.id, record: input.record, values })
    })
  }
})

export const setFolderTool = defineMcpTool({
  name: 'views_set_folder',
  title: 'Move View to Folder',
  description: 'Put a view in one of the org\'s folders on the Views page, or take it out with folder null. A folder groups views for everyone in the org, so this needs the views.pin permission. Only a view open to everyone or a team goes in a folder.',
  appId: 'views',
  scope: 'views.pin',
  input: z.object({
    org: orgInput,
    view: viewIdInput,
    folder: folderIdInput.nullable()
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, async (tx, tenant) => {
      await setViewFolder(tx, tenant, input.view, input.folder)
      return text(input.folder ? 'View moved to the folder.' : 'View taken out of its folder.', { view: input.view, folder: input.folder })
    })
  }
})

export const saveFolderTool = defineMcpTool({
  name: 'views_save_folder',
  title: 'Save Folder',
  description: 'Create a folder on the Views page (pass name, and no folder), or rename one (pass folder and name). Folders are the same for everyone in the org and hold views that belong together; they show collapsed. A new folder goes after the folders and views someone placed. Use views_arrange to move it. Needs the views.pin permission.',
  appId: 'views',
  scope: 'views.pin',
  input: z.object({
    org: orgInput,
    folder: folderIdInput.optional().describe('Folder id, from views_list. Leave out to create a folder.'),
    name: viewsFolderNameSchema
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, async (tx, tenant) => {
      let id = input.folder
      if (!id) id = await createFolder(tx, tenant, input.name)
      else await renameFolder(tx, tenant, id, input.name)
      const folders = await listFolders(tx, tenant)
      return text(input.folder ? 'Folder saved.' : 'Folder created.', { folder: id, folders: folders.map(f => ({ id: f.id, name: f.name })) })
    })
  }
})

export const deleteFolderTool = defineMcpTool({
  name: 'views_delete_folder',
  title: 'Delete Folder',
  description: 'Delete a folder from the Views page. Its views stay, back in the main list; no view is deleted. Needs the views.pin permission.',
  appId: 'views',
  scope: 'views.pin',
  input: z.object({
    org: orgInput,
    folder: folderIdInput
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, async (tx, tenant) => {
      await deleteFolder(tx, tenant, input.folder)
      return text('Folder deleted.', { folder: input.folder })
    })
  }
})

export const arrangeTool = defineMcpTool({
  name: 'views_arrange',
  title: 'Arrange Views Page',
  description: 'Put the folders and views of the Views page in an order for everyone in the org: the top of the Everyone and Teams lists (leave out folder), or the views inside one folder (pass folder). List them first to last; ones you leave out keep their order after these. Only views open to everyone or a team are in these lists. Needs the views.pin permission.',
  appId: 'views',
  scope: 'views.pin',
  input: z.object({
    org: orgInput,
    folder: folderIdInput.optional().describe('Folder id, from views_list, to order the views inside it. Leave out for the top of the lists.'),
    items: z.array(z.object({
      kind: z.enum(['folder', 'view']),
      id: z.string().uuid().describe('Folder or view id, from views_list.')
    }).strict()).min(1).max(500)
  }).strict(),
  handler: async (input, ctx) => {
    return await run(ctx, input.org, async (tx, tenant) => {
      await arrangeList(tx, tenant, input.folder ?? null, input.items)
      return text('Order saved.', { folder: input.folder ?? null, items: input.items })
    })
  }
})

export const viewsMcpTools = [
  listViewsTool,
  createViewTool,
  addTabTool,
  updateTabTool,
  setFilterTool,
  setColorsTool,
  getBoardTool,
  setColumnOrderTool,
  addCardTool,
  createCardTool,
  moveCardTool,
  moveCardsTool,
  listFieldsTool,
  addFieldTool,
  updateFieldTool,
  deleteFieldTool,
  setValuesTool,
  setFolderTool,
  saveFolderTool,
  deleteFolderTool,
  arrangeTool
]
