// The client field settings carry kind + promoted-column flag but not the
// storage class; renderers need it to know which values the list feed can
// actually show. Derived through the kernel's own storageOf so the routing
// table lives in one place.
import { isRecordsFilterGroup, RECORDS_REMINDER_KEY, RECORDS_REPEAT_KEY, storageOf } from '#records'
import type { RecordsStorage } from '#records'
import type { RecordsFieldSetting, RecordsFilterGroup } from '#records/client'
import { VIEWS_GROUPABLE_KINDS } from './views-types'
import type { ViewsBoardItem, ViewsDefinition, ViewsFieldDef, ViewsLayout } from './views-types'

/** Keys of a view's own fields start with this; type fields can't. */
export const VIEWS_FIELD_KEY_PREFIX = 'vf_'

export function viewsIsViewField(field: Pick<RecordsFieldSetting, 'key'>): boolean {
  return field.key.startsWith(VIEWS_FIELD_KEY_PREFIX)
}

/** A view's own fields shaped like type fields, so pickers and renderers take both. */
export function viewsFieldSettings(defs: ViewsFieldDef[] | undefined): RecordsFieldSetting[] {
  return (defs ?? []).map((def, index) => ({
    key: def.key,
    kind: def.kind,
    label: def.label,
    icon: null,
    section: null,
    required: false,
    hidden: false,
    order: 1000 + index,
    options: def.options ?? null,
    custom: true,
    orphan: false,
    channelType: null,
    target: null,
    multiple: def.kind === 'user_select' && def.multiple === true,
    column: null
  }))
}

export function viewsFieldStorage(field: Pick<RecordsFieldSetting, 'kind' | 'column'>): RecordsStorage {
  return storageOf({ kind: field.kind, column: field.column ?? undefined })
}

/** Puts a field's value on a feed item where cards, rows and the calendar read it. */
export function viewsSetItemValue(item: ViewsBoardItem, field: RecordsFieldSetting, value: unknown): void {
  const storage = viewsFieldStorage(field)
  if (viewsIsViewField(field)) item.viewValues = { ...item.viewValues, [field.key]: value }
  else if (field.column === 'status') item.status = typeof value === 'string' ? value : null
  else if (field.key === 'name') item.name = typeof value === 'string' ? value : ''
  else if (storage === 'jsonb' || storage === 'promoted') item.data = { ...item.data, [field.key]: value }
  else item.fields = { ...item.fields, [field.key]: value }
}

/** The grouping keys a field value puts a card under: option keys, user ids or linked record ids. */
export function viewsGroupKeys(value: unknown): string[] {
  const list = Array.isArray(value) ? value : value === null || value === undefined || value === '' ? [] : [value]
  return list.map(v => v && typeof v === 'object' ? String((v as { id: unknown }).id) : String(v))
}

/** What a tab shows when neither it nor its type names card fields. */
export const VIEWS_DEFAULT_CARD_FIELDS: Record<ViewsLayout, string[]> = {
  kanban: ['status'],
  table: ['status', 'updated_at'],
  list: ['status'],
  calendar: []
}

// Kinds whose editor fits in a card's popover. Long text, files and widget
// kinds are set from the card's details.
const CARD_SETTABLE_KINDS = new Set([
  'text', 'textarea', 'number', 'boolean', 'date', 'datetime', 'key_select',
  'multi_select', 'tags', 'user_select', 'connection', 'link'
])

/**
 * Whether a board card can set `field` itself. Status always has a value,
 * what sits under a record is added from its details or its own board, and
 * repeat and reminder wait for a due date, so those are set from the details.
 */
export function viewsCardSettable(field: RecordsFieldSetting): boolean {
  return CARD_SETTABLE_KINDS.has(field.kind)
    && !field.column && !field.hidden && !field.orphan && field.hierarchy !== 'children'
    && field.key !== RECORDS_REPEAT_KEY && field.key !== RECORDS_REMINDER_KEY
}

/** How a board or list orders when its tab saves no sort: oldest first. */
export const VIEWS_DEFAULT_SORT: { field: string, dir: 'asc' | 'desc' } = {
  field: 'created_at',
  dir: 'asc'
}

/** The sort that shows the records under a record in the order set there, which a drag changes. */
export const VIEWS_MANUAL_SORT = 'position'

/** The most cards a board shows (the server's VIEWS_BOARD_CAP); past it the board asks for a filter. */
export const VIEWS_BOARD_CAP = 500

/** How many rows a list loads at a time as it scrolls. */
export const VIEWS_LIST_PAGE = 100

export interface ViewsCardFieldChoice {
  key: string
  label: string
}

// Record columns addressable without a field definition — the server
// accepts these keys in a definition whether or not the type declares them.
const INTRINSIC_KEYS = new Set(['name', 'status', 'created_at', 'updated_at', 'closed_at'])

/** Date fields a calendar can place records by: the type's and view's dates, then Created, Updated and Done. */
export function viewsDateFields(fields: RecordsFieldSetting[]): Array<{ key: string, label: string, kind: string }> {
  return [
    ...fields.filter(f => (f.kind === 'date' || f.kind === 'datetime') && !f.hidden && !f.orphan)
      .map(f => ({ key: f.key, label: f.label, kind: f.kind })),
    { key: 'created_at', label: 'Created', kind: 'datetime' },
    { key: 'updated_at', label: 'Updated', kind: 'datetime' },
    { key: 'closed_at', label: 'Done', kind: 'datetime' }
  ]
}

/** Fields a kanban may group by, in the type's field order. */
export function viewsGroupableFields(fields: RecordsFieldSetting[]): RecordsFieldSetting[] {
  return fields.filter(f => VIEWS_GROUPABLE_KINDS.has(f.kind) && !f.hidden && !f.orphan)
}

/**
 * Drops definition entries pointing at keys the record type no longer has.
 * The server rejects a definition referencing an unknown key, so a board
 * whose grouping field was deleted — its card fields or saved filters may
 * name that field too — could otherwise never be saved back into shape.
 */
export function viewsPruneDefinition(
  definition: ViewsDefinition,
  fields: RecordsFieldSetting[]
): ViewsDefinition {
  const known = (key: string) => INTRINSIC_KEYS.has(key) || fields.some(f => f.key === key)
  const next: ViewsDefinition = { ...definition }
  if (next.cardFields) next.cardFields = next.cardFields.filter(known)
  if (next.cardShowEmpty) {
    next.cardShowEmpty = next.cardShowEmpty.filter(key => next.cardFields?.includes(key))
    if (next.cardShowEmpty.length === 0) delete next.cardShowEmpty
  }
  if (next.cardConnections) {
    next.cardConnections = Object.fromEntries(
      Object.entries(next.cardConnections).filter(([key]) => fields.some(f => f.key === key && f.kind === 'connection')))
  }
  if (next.filter) next.filter = viewsPruneFilter(next.filter, known)
  if (next.sort && !known(next.sort.field)) delete next.sort
  return next
}

/** Drops filter rules (and emptied groups) that name fields the type no longer has. */
export function viewsPruneFilter(group: RecordsFilterGroup, known: (key: string) => boolean): RecordsFilterGroup {
  const rules: RecordsFilterGroup['rules'] = []
  for (const node of group.rules) {
    if (isRecordsFilterGroup(node)) {
      const inner = viewsPruneFilter(node, known)
      if (inner.rules.length > 0) rules.push(inner)
    } else if (known(node.field)) {
      rules.push(node)
    }
  }
  return { match: group.match, rules }
}

// Intrinsic record values any view can show. `name` is left out — it always
// renders as the card title / first table column.
const INTRINSIC_CHOICES: ViewsCardFieldChoice[] = [
  { key: 'status', label: 'Status' },
  { key: 'created_at', label: 'Created' },
  { key: 'updated_at', label: 'Updated' },
  { key: 'closed_at', label: 'Done' }
]

/**
 * The values a view can put on its cards / in its table columns: the record
 * intrinsics plus every field of the type. Values living outside the record
 * row are fetched for the chosen keys by the view feed, so any field can be
 * shown.
 */
export function viewsCardFieldChoices(fields: RecordsFieldSetting[]): ViewsCardFieldChoice[] {
  const statusField = fields.find(f => f.column === 'status')
  const choices = INTRINSIC_CHOICES.map(choice =>
    choice.key === 'status' && statusField
      ? { key: 'status', label: statusField.label }
      : choice)
  for (const field of fields) {
    // Promoted columns are reachable through the intrinsics above.
    if (field.hidden || field.orphan || field.column) continue
    choices.push({ key: field.key, label: field.label })
  }
  return choices
}

/**
 * Every user id a view's feed refers to — values of its user fields (the
 * type's and the view's own), plus
 * the grouping values when a board is grouped by one (those become its
 * columns). The names behind these ids come from a directory page that need
 * not contain them, so the view resolves exactly what it shows.
 */
export function viewsReferencedUserIds(
  items: Array<{ fields?: Record<string, unknown>, groupValues?: string[], viewValues?: Record<string, unknown> }>,
  fields: RecordsFieldSetting[],
  groupFieldKey: string | null
): string[] {
  const userKeys = fields.filter(f => f.kind === 'user_select').map(f => f.key)
  const groupIsUser = !!groupFieldKey && userKeys.includes(groupFieldKey)
  if (userKeys.length === 0) return []

  const ids = new Set<string>()
  const add = (raw: unknown) => {
    if (Array.isArray(raw)) raw.forEach(add)
    else if (typeof raw === 'string' && raw !== '') ids.add(raw)
  }
  for (const item of items) {
    for (const key of userKeys) add(item.fields?.[key] ?? item.viewValues?.[key])
    if (groupIsUser) add(item.groupValues)
  }
  return [...ids]
}

/**
 * The values a view can order by. The list engine sorts on the record row's
 * own columns and on jsonb-stored values; the other storages live in side
 * tables it cannot order by, so they're left out.
 */
export function viewsSortChoices(fields: RecordsFieldSetting[]): ViewsCardFieldChoice[] {
  const statusField = fields.find(f => f.column === 'status')
  const choices: ViewsCardFieldChoice[] = [
    { key: 'name', label: 'Name' },
    { key: 'status', label: statusField?.label ?? 'Status' },
    { key: 'created_at', label: 'Created' },
    { key: 'updated_at', label: 'Updated' },
    { key: 'closed_at', label: 'Done' }
  ]
  for (const field of fields) {
    if (field.hidden || field.orphan || field.column) continue
    if (viewsFieldStorage(field) === 'jsonb') {
      choices.push({ key: field.key, label: field.label })
    }
  }
  return choices
}
