// Shared records manifest types — the code-owned definition layer for record
// types and their fields, imported by both server and client via the
// `#records` alias. One field-kind registry drives storage routing,
// validation, rendering, and filtering, so adding a kind is a change in
// exactly one vocabulary.
//
// The vocabulary names the communication_channel kind and its `channels`
// storage, but the kernel holds no channel behavior: the layer that owns
// channels (crm) registers a storage driver for them (server) and a field
// widget (client). Without that layer the kind is not offered.

import type { Component } from 'vue'
import { getRecordsFieldKind, isRecordsLayerFieldKind } from '../../client/registered-kinds'

// The records permission set, for layers that register MCP tools under
// records scopes and must make sure those scopes exist first.
export { RECORDS_PERMISSIONS, RECORDS_PERMISSION_META } from './permissions'
// The filter tree's runtime helpers, importable from '#records' in client code.
export {
  isRecordsFilterGroup,
  isRecordsKernelFilterOp,
  recordsFilterOpLabel,
  recordsFilterOps,
  recordsFilterOpsFor,
  recordsFilterRuleCount,
  recordsFilterValueShape,
  RECORDS_FILTER_INTRINSIC_KINDS,
  RECORDS_FILTER_MAX_DEPTH,
  RECORDS_FILTER_ME,
  RECORDS_FILTER_OP_LABELS,
  RECORDS_FILTER_VALUE_SHAPE
} from '../../client/filters'
// Field kinds other layers register, client and server alike.
export {
  getRecordsFieldKind,
  getRecordsFieldKinds,
  isRecordsLayerFieldKind,
  recordsMissingKindMessage,
  registerRecordsFieldKind
} from '../../client/registered-kinds'
export type { RecordsFieldKindCompare, RecordsFieldKindDef, RecordsFieldKindSearch } from '../../client/registered-kinds'

export type RecordsBuiltinFieldKind =
  | 'text'
  | 'textarea'
  /** Formatted long text, stored as Markdown. */
  | 'rich_text'
  | 'number'
  | 'boolean'
  | 'date'
  | 'datetime'
  | 'key_select'
  | 'multi_select'
  | 'tags'
  | 'user_select'
  | 'communication_channel'
  | 'connection'
  | 'link'
  | 'attachments'
  | 'ref'

/**
 * Kinds layers register and their value types. A layer widens it for each
 * kind it registers (`registerRecordsFieldKind`), so manifest fields of that
 * kind type their values:
 * `declare module '#records' { interface RecordsFieldKindRegistry { 'billing.money': Money } }`
 */
export interface RecordsFieldKindRegistry {}

export type RecordsFieldKind = RecordsBuiltinFieldKind | Extract<keyof RecordsFieldKindRegistry, string>

// Where a field's values physically live:
//   promoted    — a real column on records_entries (name, status)
//   jsonb       — a key in records_entries.data (single-value scalars)
//   entries     — rows in records_field_entries (multi-value kinds)
//   user_refs   — rows in records_user_refs (user references)
//   connections — rows in records_connections (record↔record edges)
//   channels    — a registered storage driver (the crm layer's channel service)
//   attachments — rows in records_attachments (uploaded files, bytes in object storage)
// A `ref` keeps the id it points at as a jsonb scalar.
export type RecordsStorage = 'promoted' | 'jsonb' | 'entries' | 'user_refs' | 'connections' | 'channels' | 'attachments'

export interface RecordsFieldOption {
  label: string
  color?: string
  description?: string
  /** Soft-removed options stay for historical values but are not offered. */
  deleted?: boolean
  /** Status options only: this status means the record is closed (archived). */
  closed?: boolean
  /**
   * Closed-reason options only, code-declared and read by the crm layer's
   * closing hook: closing with this reason revokes every consent on the
   * record's addresses ("asked to be removed").
   */
  revokesConsent?: boolean
}

export interface RecordsFieldDef {
  kind: RecordsFieldKind
  /** Code-owned default label; admins override via records_fields rows. */
  label: string
  /** Code-owned default icon; admins override via records_fields rows. */
  icon?: string
  description?: string
  /** Section key referencing the manifest's `sections` map. */
  section?: string
  required?: boolean
  default?: unknown
  order?: number
  hidden?: boolean
  /** key_select / multi_select choices; tags may seed a vocabulary. */
  options?: Record<string, RecordsFieldOption>
  /** Presence promotes the field to a real column on records_entries. */
  column?: 'name' | 'status'
  /** user_select: allow multiple users (assigned_to is multi-user). */
  multiple?: boolean
  /**
   * user_select: naming someone lets them see the record. Only fields whose
   * purpose is handing a record to a person (an assignee) set it; every other
   * people field only records who is involved.
   */
  grantsAccess?: boolean
  /**
   * user_select: the field can also name records of the people type another
   * layer registers (the crm layer's contacts). They show in the field but
   * are shared nothing, told nothing and reminded of nothing. `false` keeps
   * admins from turning it on, for a field its layer reads as users only.
   */
  peopleRecords?: boolean
  /**
   * user_select with `multiple`: everyone who can see a record can add or
   * remove themselves, without edit access. With `readOnly`, that is the only
   * way anyone changes it. It never grants access, even with `grantsAccess`.
   */
  selfService?: boolean
  /** connection: target record-type key. */
  target?: string
  /** connection: field key on the target type used for reverse reads. */
  reverseKey?: string
  /**
   * connection to the field's own type: 'parent' holds a record's one parent
   * and 'children' (its `reverseKey` pair) the records under it. The kernel
   * keeps each record's chain of ancestors, refuses loops, and lets whoever
   * can see or edit a record see or edit everything under it.
   */
  hierarchy?: 'parent' | 'children'
  /** communication_channel: channel type key ('email', 'phone', ...). */
  channelType?: string
  /** communication_channel: the field holds at most one address. */
  single?: boolean
  /** ref: the registered ref source its ids belong to ('meetings'). */
  source?: string
  /**
   * Set only by the system (a public form, an import): people see the value
   * but can't change it, and their writes to it are refused.
   */
  readOnly?: boolean
  /**
   * Long text: while empty, an add button under the record's main text
   * instead of an open editor, for notes most records never need.
   */
  emptyAsButton?: boolean
  /**
   * Whether text search (a list's `q`, records_search) matches this field's
   * values. Defaults to its kind's (RECORDS_SEARCHABLE_KINDS); kinds missing
   * there can't be searched.
   */
  searchable?: boolean
  /** Kind-specific extras with no schema of their own. */
  settings?: Record<string, unknown>
}

/** How a connection field shows on a card. */
export type RecordsCardConnectionDisplay = 'names' | 'count' | 'progress'

/** A card layout: which fields a card or table row shows, in order. */
export interface RecordsCardLayout {
  fields: string[]
  /** Per connection field shown on the card; unlisted ones show names. */
  connections?: Record<string, RecordsCardConnectionDisplay>
  /** An attachments field whose first image tops the card as its cover. */
  cover?: string
  /** Card fields that stay on board cards while empty, so they can be set from the card. */
  showEmpty?: string[]
}

export interface RecordTypeManifest {
  key: string
  /** Plural display label ('Contacts'). */
  label: string
  labelSingular: string
  icon?: string
  /** Field key of the key_select promoted to the status column. */
  statusField?: string
  /** Field key of the key_select holding why a closed record was closed. */
  closedReasonField?: string
  /**
   * Field key of the date or datetime field holding when a record is due.
   * Records of a type with one can repeat: closing one makes the next.
   */
  dueField?: string
  /** Code-owned sections; RecordsFieldDef.section references these keys. */
  sections?: Record<string, { label: string, order?: number }>
  fields: Record<string, RecordsFieldDef>
  /**
   * Permission-slug namespace for this type's actions (`<prefix>.<action>`).
   * Defaults to the generic `records.entries` set every runtime type shares.
   */
  permissionPrefix?: string
  /**
   * The app whose per-org switch gates this type's records (contacts → crm).
   * Types without one are reachable wherever the records layer is loaded.
   */
  app?: string
  /**
   * Whether putting a record on a shared board makes it visible to the
   * board's viewers. Defaults to true; types holding personal data opt out.
   */
  boardsGrantVisibility?: boolean
  /** Default card layout boards and tables over this type start from. */
  card?: RecordsCardLayout
}

// A type with a due date has a reminder and a repeat. A manifest may declare
// these fields itself (to place them) by spreading the defs below under the
// same keys.
export const RECORDS_REMINDER_KEY = 'reminder'
export const RECORDS_REPEAT_KEY = 'repeat'

/** How long before the due date each reminder option reminds. */
export const RECORDS_REMINDER_OFFSETS: Record<string, { days?: number, months?: number }> = {
  due_day: {},
  day_1: { days: 1 },
  days_3: { days: 3 },
  week_1: { days: 7 },
  weeks_2: { days: 14 },
  month_1: { months: 1 },
  months_3: { months: 3 }
}

/** On its day, the record's assignees (else whoever set it) get a reminder. */
export const RECORDS_REMINDER_FIELD = {
  kind: 'key_select',
  label: 'Reminder',
  icon: 'i-lucide-bell',
  order: 90,
  options: {
    due_day: { label: 'On the due date' },
    day_1: { label: '1 day before' },
    days_3: { label: '3 days before' },
    week_1: { label: '1 week before' },
    weeks_2: { label: '2 weeks before' },
    month_1: { label: '1 month before' },
    months_3: { label: '3 months before' }
  }
} as const satisfies RecordsFieldDef

/** How far each repeat option moves a record's dates. */
export const RECORDS_REPEAT_INTERVALS: Record<string, { days?: number, months?: number }> = {
  weekly: { days: 7 },
  monthly: { months: 1 },
  quarterly: { months: 3 },
  yearly: { months: 12 }
}

/** Closing a record that repeats makes the next one, due one interval later. */
export const RECORDS_REPEAT_FIELD = {
  kind: 'key_select',
  label: 'Repeat',
  icon: 'i-lucide-repeat',
  order: 91,
  options: {
    weekly: { label: 'Every week' },
    monthly: { label: 'Every month' },
    quarterly: { label: 'Every 3 months' },
    yearly: { label: 'Every year' }
  }
} as const satisfies RecordsFieldDef

// Every type has tags, always shown. A manifest places them by declaring a
// tags field under this key.
export const RECORDS_TAGS_KEY = 'tags'

export const RECORDS_DEFAULT_TAGS_FIELD = {
  kind: 'tags',
  label: 'Tags',
  order: 2
} as const satisfies RecordsFieldDef

/** Whether `field` is a type's always-shown tags field. */
export function isRecordsTagsField(field: { key: string, kind: string }): boolean {
  return field.key === RECORDS_TAGS_KEY && field.kind === 'tags'
}

/**
 * The built-in kinds text search can match, each with whether its fields are
 * searched by default. A multi-select matches on its options' labels. A kind
 * another layer registers says the same with its `search`.
 */
export const RECORDS_SEARCHABLE_KINDS: Partial<Record<RecordsFieldKind, boolean>> = {
  text: true,
  textarea: true,
  rich_text: true,
  tags: false,
  multi_select: false
}

/** Whether search can match fields of `kind` at all. */
export function recordsKindCanSearch(kind: string): boolean {
  if (isRecordsLayerFieldKind(kind)) return !!getRecordsFieldKind(kind)?.search
  return kind in RECORDS_SEARCHABLE_KINDS
}

/** Whether a field of `kind` is searched when nothing says otherwise. */
export function recordsKindSearchedByDefault(kind: string): boolean {
  if (isRecordsLayerFieldKind(kind)) return getRecordsFieldKind(kind)?.search?.default ?? false
  return RECORDS_SEARCHABLE_KINDS[kind as RecordsFieldKind] ?? false
}

/** Identity helper that preserves literal types (option keys stay literal). */
// Type keys that would collide with the records app's own pages
// (/records/settings), so no record type can take them.
export const RECORDS_RESERVED_TYPE_KEYS: readonly string[] = ['settings']

export function defineRecordType<const M extends RecordTypeManifest>(manifest: M): M {
  return manifest
}

export function storageOf(def: Pick<RecordsFieldDef, 'kind' | 'column'>): RecordsStorage {
  if (def.column) return 'promoted'
  switch (def.kind) {
    case 'multi_select':
    case 'tags':
    case 'link':
      return 'entries'
    case 'user_select':
      return 'user_refs'
    case 'connection':
      return 'connections'
    case 'communication_channel':
      return 'channels'
    case 'attachments':
      return 'attachments'
    default:
      return 'jsonb'
  }
}

// A people field's value lists the users it names by id and the people
// records it names (contacts) as `record:<id>`.
export const RECORDS_PERSON_REF_PREFIX = 'record:'

/** Whether a people field value names a people record rather than a user. */
export function isRecordsPersonRef(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(RECORDS_PERSON_REF_PREFIX)
}

/** The record id a `record:<id>` people field value names. */
export function recordsPersonRefId(value: string): string {
  return value.slice(RECORDS_PERSON_REF_PREFIX.length)
}

/** The people field value naming a people record. */
export function recordsPersonRef(recordId: string): string {
  return `${RECORDS_PERSON_REF_PREFIX}${recordId}`
}

// ---------------------------------------------------------------------------
// Hydrated value shapes
// ---------------------------------------------------------------------------

export interface RecordsLinkValue {
  url: string
  label?: string
}

/** An uploaded file as it appears on a hydrated record. */
export interface RecordsAttachmentValue {
  id: string
  name: string
  mime: string
  size: number
  /** A time-limited link to the file. */
  url: string
}

/**
 * A ref as it appears on a hydrated record: the id plus the label and link
 * its source resolved. `hidden` when the caller can't see the target,
 * `missing` when it no longer exists; both withhold the label ('').
 */
export interface RecordsRefValue {
  id: string
  label: string
  url?: string
  hidden?: true
  missing?: true
}

/** A connection edge as it appears on a hydrated record — id plus the
 * target record's display name, resolved server-side in one batched query. */
export interface RecordsConnectedRecord {
  id: string
  name: string
  /** The caller can't open the linked record: its name is withheld (''). */
  hidden?: true
}

type FieldValue<F extends RecordsFieldDef> =
  F['kind'] extends 'text' | 'textarea' | 'rich_text' ? string | null
    : F['kind'] extends 'number' ? number | null
      : F['kind'] extends 'boolean' ? boolean | null
        : F['kind'] extends 'date' | 'datetime' ? string | null
          : F['kind'] extends 'key_select'
            ? (F['options'] extends Record<string, RecordsFieldOption> ? Extract<keyof F['options'], string> | null : string | null)
            : F['kind'] extends 'multi_select' | 'tags' ? string[]
              : F['kind'] extends 'user_select'
                ? (F['multiple'] extends true ? string[] : string | null)
                : F['kind'] extends 'connection' ? RecordsConnectedRecord[]
                  // Shaped by the layer that registers the channel storage driver.
                  : F['kind'] extends 'communication_channel' ? unknown[]
                    : F['kind'] extends 'link' ? RecordsLinkValue[]
                      : F['kind'] extends 'attachments' ? RecordsAttachmentValue[]
                        : F['kind'] extends 'ref' ? RecordsRefValue | null
                          : F['kind'] extends keyof RecordsFieldKindRegistry ? RecordsFieldKindRegistry[F['kind']] | null
                            : unknown

/** Logical (post-hydration) record shape derived from a manifest. */
export type InferRecordShape<M extends RecordTypeManifest> = {
  [K in keyof M['fields']]: FieldValue<M['fields'][K]>
}

// Open registry: each layer that registers a record type widens this via
// `declare module '#records'`, the same pattern as core's #permissions.
export interface RecordTypeRegistry {}

export type RecordShape<K extends keyof RecordTypeRegistry> = RecordTypeRegistry[K]

// ---------------------------------------------------------------------------
// Client-side extension registries
// ---------------------------------------------------------------------------
// Core's registries are server-side and can't carry Vue components, so the
// records UI exposes these small client registries for OTHER layers. Each
// is optional both ways: the UI works with nothing registered, and a layer
// that registers depends on records, never the reverse. Registering layers
// call these from a Nuxt app plugin. A repeat registration with the same id
// replaces the earlier one (HMR-safe). Registration happens at app-plugin
// init, before any record page renders, so readers' results are stable.

function upsert<T extends { id: string }>(list: T[], entry: T): void {
  const i = list.findIndex(e => e.id === entry.id)
  if (i >= 0) list[i] = entry
  else list.push(entry)
}

function forType<T extends { recordTypes?: string[], order?: number }>(list: T[], recordType: string): T[] {
  return list
    .filter(p => !p.recordTypes?.length || p.recordTypes.includes(recordType))
    .sort((a, b) => (a.order ?? 100) - (b.order ?? 100))
}

/** A panel on the record detail page, after the field sections. */
export interface RecordsDetailPanel {
  id: string
  /** Record-type keys this panel renders for; omit/empty = every type. */
  recordTypes?: string[]
  /** Receives `recordId` + `recordType` props. */
  component: Component
  /** Ascending render order among panels (default 100). */
  order?: number
  /** 'top' renders it first in the main column, above the long text fields. */
  placement?: 'top' | 'bottom'
}

const _detailPanels: RecordsDetailPanel[] = []

export function registerRecordsDetailPanel(panel: RecordsDetailPanel): void {
  upsert(_detailPanels, panel)
}

export function getRecordsDetailPanels(recordType: string): RecordsDetailPanel[] {
  return forType(_detailPanels, recordType)
}

/** One entry a timeline source adds to a record's timeline. */
export interface RecordsTimelineSourceEntry {
  /** Unique within the source. */
  id: string
  /** ISO timestamp the entry sorts by among comments and activity. */
  createdAt: string
  /** Handed to the source's component as `entry`. */
  data: unknown
}

/**
 * Another stream a record's timeline merges with its comments and activity
 * (a feedback item's messages with the person who sent it). `load` returns
 * all of its entries for the record; `component` renders one and receives
 * `entry` (the entry's `data`), `recordId` and `recordType`, and may emit
 * `changed` after changing the record, which refreshes the record and its
 * timeline.
 */
export interface RecordsTimelineSource {
  id: string
  /** Record-type keys this source applies to; omit/empty = every type. */
  recordTypes?: string[]
  load: (args: { recordType: string, recordId: string }) => Promise<RecordsTimelineSourceEntry[]>
  component: Component
  order?: number
}

const _timelineSources: RecordsTimelineSource[] = []

export function registerRecordsTimelineSource(source: RecordsTimelineSource): void {
  upsert(_timelineSources, source)
}

export function getRecordsTimelineSources(recordType: string): RecordsTimelineSource[] {
  return forType(_timelineSources, recordType)
}

/**
 * Another way to write on a record's timeline, offered as a tab beside the
 * comment box (Message the person who sent it). `component` receives
 * `recordId` and `recordType`, and emits `sent` once it has written, which
 * refreshes the timeline, and `activate` to bring its tab forward (a saved
 * draft waiting in it). In a conversation every tab stays mounted, so it can.
 */
export interface RecordsComposerMode {
  id: string
  /** Record-type keys this mode applies to; omit/empty = every type. */
  recordTypes?: string[]
  label: string
  icon: string
  /** Ascending tab order; the comment tab comes after every mode. */
  order?: number
  component: Component
}

const _composerModes: RecordsComposerMode[] = []

export function registerRecordsComposerMode(mode: RecordsComposerMode): void {
  upsert(_composerModes, mode)
}

export function getRecordsComposerModes(recordType: string): RecordsComposerMode[] {
  return forType(_composerModes, recordType)
}

/**
 * Marks comments on these types as internal notes, for types whose timeline
 * also holds messages to someone outside (feedback): the comment tab and each
 * comment carry `label` and a lock, and comments are tinted. `closeOption`
 * adds a checkbox beside the note's button that also sets the record's status
 * (feedback's "Mark as done"), with no closing reason asked.
 */
export interface RecordsInternalComments {
  id: string
  recordTypes?: string[]
  label: string
  closeOption?: { label: string, status: string }
}

const _internalComments: RecordsInternalComments[] = []

export function registerRecordsInternalComments(entry: RecordsInternalComments): void {
  upsert(_internalComments, entry)
}

export function getRecordsInternalComments(recordType: string): RecordsInternalComments | null {
  return forType(_internalComments, recordType)[0] ?? null
}

/**
 * Shows these types' timelines as a conversation: oldest first with "Load
 * older" at the top, entries as cards on a vertical line, field changes as
 * one quiet line each, and the composer at the end. For records that are a
 * thread with someone (a feedback item); other types read newest first.
 */
export interface RecordsConversation {
  id: string
  recordTypes?: string[]
  /** The timeline's heading ('Conversation'). */
  heading: string
  /** Leaves out the "created this record" row, when a timeline source shows how it began. */
  hideCreated?: boolean
}

const _conversations: RecordsConversation[] = []

export function registerRecordsConversation(entry: RecordsConversation): void {
  upsert(_conversations, entry)
}

export function getRecordsConversation(recordType: string): RecordsConversation | null {
  return forType(_conversations, recordType)[0] ?? null
}

/**
 * A control in the heading of a record's list of children (a task's
 * subtasks), such as a link to another way of looking at them.
 */
export interface RecordsChildrenAction {
  id: string
  /** Record-type keys this control renders for; omit/empty = every type. */
  recordTypes?: string[]
  /** Receives `recordId` + `recordType` props, those of the parent record. */
  component: Component
  /** Ascending render order among controls (default 100). */
  order?: number
}

const _childrenActions: RecordsChildrenAction[] = []

export function registerRecordsChildrenAction(action: RecordsChildrenAction): void {
  upsert(_childrenActions, action)
}

export function getRecordsChildrenActions(recordType: string): RecordsChildrenAction[] {
  return forType(_childrenActions, recordType)
}

/**
 * Replaces the plain field row for one kind on the detail page. Receives
 * `field`, `value`, `record` and `editable` props, and emits `refresh` after
 * changing the record through its own routes.
 */
export interface RecordsFieldWidget {
  id: string
  kind: RecordsFieldKind
  component: Component
}

const _fieldWidgets: RecordsFieldWidget[] = []

export function registerRecordsFieldWidget(widget: RecordsFieldWidget): void {
  upsert(_fieldWidgets, widget)
}

export function getRecordsFieldWidget(kind: string): RecordsFieldWidget | undefined {
  return _fieldWidgets.find(w => w.kind === kind)
}

/**
 * The components of a kind another layer registered (`registerRecordsFieldKind`).
 * `input` edits a value on the detail page and in the create modal: it takes
 * `field`, `modelValue` and `disabled` props, emits `update:modelValue` as
 * the value changes (the create modal's draft) and `commit` once it settles
 * (the detail page saves it; null clears it), and leaves Enter to the
 * surrounding form. `view` shows a value read-only; without one the kind's
 * `format` text shows.
 */
export interface RecordsFieldKindComponents {
  kind: RecordsFieldKind
  input: Component
  view?: Component
}

const _kindComponents = new Map<string, RecordsFieldKindComponents>()

export function registerRecordsFieldKindComponents(entry: RecordsFieldKindComponents): void {
  _kindComponents.set(entry.kind, entry)
}

export function getRecordsFieldKindComponents(kind: string): RecordsFieldKindComponents | undefined {
  return _kindComponents.get(kind)
}

/**
 * Extra inputs the schema builder shows when creating a field of one kind.
 * The component takes `v-model` over the kind's extra create-body keys
 * (e.g. `{ channelType }`) and a `readonly` prop for the edit view.
 */
export interface RecordsFieldKindSettings {
  id: string
  kind: RecordsFieldKind
  component: Component
  /** True once the extra keys hold everything a create needs. */
  isComplete?: (value: Record<string, unknown>) => boolean
}

const _kindSettings: RecordsFieldKindSettings[] = []

export function registerRecordsFieldKindSettings(entry: RecordsFieldKindSettings): void {
  upsert(_kindSettings, entry)
}

export function getRecordsFieldKindSettings(kind: string): RecordsFieldKindSettings | undefined {
  return _kindSettings.find(s => s.kind === kind)
}

/** A section on the records settings page, after the record-type list. */
export interface RecordsSettingsSection {
  id: string
  title: string
  component: Component
  order?: number
}

const _settingsSections: RecordsSettingsSection[] = []

export function registerRecordsSettingsSection(section: RecordsSettingsSection): void {
  upsert(_settingsSections, section)
}

export function getRecordsSettingsSections(): RecordsSettingsSection[] {
  return [..._settingsSections].sort((a, b) => (a.order ?? 100) - (b.order ?? 100))
}

/**
 * Where a type's records live in the UI, as an app-local path ('/crm' for
 * contacts). Types without one live under the records app.
 */
export interface RecordsTypeRoute {
  id: string
  recordType: string
  /** App path with no org prefix, e.g. '/crm'. Detail pages are `<base>/<id>`. */
  base: string
}

const _typeRoutes: RecordsTypeRoute[] = []

export function registerRecordsTypeRoute(route: RecordsTypeRoute): void {
  upsert(_typeRoutes, route)
}

export function getRecordsTypeRoute(recordType: string): RecordsTypeRoute | undefined {
  return _typeRoutes.find(r => r.recordType === recordType)
}
