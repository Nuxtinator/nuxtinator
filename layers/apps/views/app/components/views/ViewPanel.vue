<script setup lang="ts">
// One open view: header (name, its tabs, share, view menu), the active
// tab's toolbar and renderer, and the interaction plumbing — moves, calendar
// reschedules, quick-add (through the
// records create route, or as one of a hand-picked view's own cards), the
// list's done checkbox, fields set from a card, removing cards, a card's
// right-click menu (copy link, favorite, duplicate, delete), tab and
// definition updates, the column order of field-grouped tabs, and the view's own
// fields (managed by its owner, filled in by its editors). Changes made on
// the board show at once and go back only if their save fails
// (useViewsDetail's optimistic); a quick-added card is pending, dimmed and
// inert, until the server has created it. The active tab
// rides in ?tab= so a tab can be linked to. Writes that would hand a card to
// someone who can't see it ask first (useRecordsShareConfirm). A view that
// stands for a record (a task's subtasks board) shows what leads to it as a
// trail in place of the Built-in badge, its name opens the record, and a star
// beside it adds the board to the caller's favorites. Embedded in
// another app's page, it takes the height its parent gives it, keeps the
// active tab to itself and links out to the full view.
import { generateKeyBetween, generateNKeysBetween } from 'fractional-indexing'
import { recordsFilterRuleCount } from '#records'
import type { RecordsFieldSetting, RecordsFilterGroup } from '#records/client'
import type {
  ViewsBoardItem,
  ViewsCardLayout,
  ViewsColorRule,
  ViewsColumnDef,
  ViewsConnectionDisplay,
  ViewsDefinition,
  ViewsTab,
  ViewsTabView
} from '../../utils/views-types'
import { VIEWS_LAYOUT_META, viewsDragMode, viewsIsViewId, viewsSubtasksViewId, viewsViewPath } from '../../utils/views-types'
import { viewsBoardLinkToken } from '../../utils/views-board-link'
import { viewsPlaceColumn } from '../../utils/views-column-order'
import type { ViewsMovePayload } from '../../composables/useViewsDetail'
import { VIEWS_CARD_MENU_KEY, type ViewsCardMenuItem } from '../../composables/useViewsCardMenu'
import type { ViewsTabChoice } from '../../components/views/TabModal.vue'

const props = defineProps<{
  viewId: string
  embedded?: boolean
  /** An embedded panel that is its page's main content (a Feedback project's
   *  board) keeps its open card in the page's URL too, so it can be linked. */
  cardInUrl?: boolean
}>()

const route = useRoute()
const router = useRouter()
const toast = useToast()
const confirmAction = useConfirm()
const viewsPath = useViewsPath()
const viewId = computed(() => props.viewId)
const embeddedTab = ref<string | null>(null)
const requestedTab = computed(() => {
  if (props.embedded) return embeddedTab.value
  return typeof route.query.tab === 'string' ? route.query.tab : null
})

// The month a calendar tab shows, kept across tab switches for the session.
const calendarMonth = ref(viewsDayKey(new Date()).slice(0, 7))
const weekStart = viewsWeekStart()
const calendarDays = computed(() => viewsMonthGrid(calendarMonth.value, weekStart))
const calendarRange = computed(() => ({ from: calendarDays.value[0]!, to: calendarDays.value[calendarDays.value.length - 1]! }))

const {
  view, tab, records, pending, error,
  q, sort, dir, page, pageSize,
  refresh, refreshRecords, loadMore, beginDrag, endDrag, optimistic, move
} = useViewsDetail(viewId, requestedTab, calendarRange)
if (!props.embedded) useHead({ title: () => view.value?.name || undefined })

function selectTab(id: string) {
  if (props.embedded) embeddedTab.value = id
  else router.replace({ query: { ...route.query, tab: id } })
}

// --- drilling into a record's own board ---------------------------------------

// A view that stands for a record (a task's subtasks board) was reached from
// another view, named in ?from=, through the boards of the records in ?path=;
// every board opened below keeps naming the view and adds this record to the
// path, so the header's trail is the steps the person took.
const fromViewId = computed(() =>
  !props.embedded && viewsIsViewId(route.query.from) ? route.query.from : null)
const originId = computed<string | null>(() =>
  view.value?.recordId ? fromViewId.value : view.value?.id ?? null)
const pathIds = computed(() => fromViewId.value ? viewsParsePath(route.query.path) : [])
const drillPath = computed<string[]>(() =>
  view.value?.recordId ? [...pathIds.value, view.value.recordId] : [])
provide(VIEWS_ORIGIN_KEY, originId)
provide(VIEWS_PATH_KEY, drillPath)
const { viewRoute } = useViewsSubtasksBoard(originId, drillPath)

const originView = ref<{ id: string, name: string } | null>(null)
watch(() => view.value?.recordId ? fromViewId.value : null, async (id) => {
  originView.value = null
  if (!id) return
  try {
    const origin = await $fetch<{ id: string, name: string }>(`/api/views/${id}`)
    if (fromViewId.value === id) originView.value = { id: origin.id, name: origin.name }
  } catch {
    // The trail starts at the first record instead.
  }
}, { immediate: true })

/**
 * What leads to this view: the view the person started from, then the records
 * whose boards they went through. Opened without a starting view (a shared
 * link), it's every record above.
 */
const trail = computed(() => {
  const v = view.value
  if (!v?.recordId) return []
  const above = v.trail.map(crumb => ({ ...crumb, recordId: crumb.id.slice(viewsSubtasksViewId('').length) }))
  const records = fromViewId.value ? above.filter(crumb => pathIds.value.includes(crumb.recordId)) : above
  return [
    ...(originView.value ? [{ ...originView.value, to: viewRoute(originView.value.id) }] : []),
    ...records.map((crumb, i) => ({ id: crumb.id, name: crumb.name, to: viewRoute(crumb.id, records.slice(0, i).map(r => r.recordId)) }))
  ]
})
// The in-app page that opened this view (the router's previous history entry),
// so back returns to it rather than to the views list. Tab and card changes
// replace the history entry, so they keep it.
const openedFrom = ref<string | null>(null)
watch(() => route.path, () => {
  const back = import.meta.client ? window.history.state?.back : null
  openedFrom.value = typeof back === 'string' && back.split('?')[0] !== route.path ? back : null
}, { immediate: true })

const backTo = computed(() => trail.value[trail.value.length - 1]?.to ?? openedFrom.value ?? viewsPath(''))
const backLabel = computed(() => {
  if (trail.value.length > 0) return `Back to ${trail.value[trail.value.length - 1]!.name}`
  return openedFrom.value ? 'Back' : 'Back to views'
})

// --- record type fields (renderers + filter vocabulary) ---------------------

const { types, ensureTypes, getFields } = useRecordsTypes()
const fields = ref<RecordsFieldSetting[]>([])
// The views list knows the type before the view itself arrives.
const { items: listedViews, builtIns: listedBuiltIns } = useViewsList()
const recordTypeKey = computed(() => view.value?.recordTypeKey
  ?? [...listedViews.value, ...listedBuiltIns.value].find(v => v.id === viewId.value)?.recordTypeKey)
watch(recordTypeKey, async (key) => {
  fields.value = []
  if (!key) return
  ensureTypes().catch(() => {
    // canCreate stays false until the catalog loads.
  })
  try {
    const res = await getFields(key)
    if (key === recordTypeKey.value) fields.value = res.fields
  } catch {
    // Renderers degrade to name-only cards; the feed still loads.
  }
}, { immediate: true })

// The type's fields followed by the view's own: every picker and renderer
// takes both.
const allFields = computed<RecordsFieldSetting[]>(() =>
  [...fields.value, ...viewsFieldSettings(view.value?.definition.fields)])
const viewFields = computed(() => viewsFieldSettings(view.value?.definition.fields))
const shareConfirm = useRecordsShareConfirm()

// The people this view shows are resolved by id: the shared directory holds
// one page of the org's members, and a record may reference anyone.
// The directory is asked for along with the view, so the ids left to resolve
// are only those of people it doesn't list.
const { ensureUsers, ensureUserIds } = useRecordsUsers()
const directory = ensureUsers().catch(() => {
  // Everyone is resolved by id instead.
})
watch([records, allFields], async ([recs, defs]) => {
  if (!recs || defs.length === 0) return
  const ids = viewsReferencedUserIds(
    recs.items,
    defs,
    tab.value?.definition.groupField ?? null
  )
  if (ids.length === 0) return
  await directory
  ensureUserIds(ids).catch(() => {
    // Unresolved ids render as "Unknown user"; the board still works.
  })
})

const typeInfo = computed(() =>
  types.value.find(t => t.key === view.value?.recordTypeKey) ?? null)
const canEditDefinition = computed(() =>
  view.value?.accessLevel === 'edit' || view.value?.accessLevel === 'owner')
// Creating takes the type's create permission; on a hand-picked view it also
// takes 'edit' on the view, since the record becomes one of its cards. So
// does a tab whose filters or grouping set one of the view's own fields on a
// new card: without it the card would miss that value and drop off the tab.
const canCreate = computed(() => {
  const typeAllows = typeInfo.value?.canCreate ?? false
  if (!typeAllows) return false
  return picked.value || setsViewFields.value ? canEditDefinition.value : true
})
const setsViewFields = computed(() => {
  const v = view.value
  const t = tab.value
  if (!v || !t || viewFields.value.length === 0) return false
  if (t.definition.groupField?.startsWith(VIEWS_FIELD_KEY_PREFIX)) return true
  const pinned = viewsFilterPrefill([v.definition.filter, t.definition.filter], allFields.value, myUserId.value)
  return Object.keys(pinned).some(key => key.startsWith(VIEWS_FIELD_KEY_PREFIX))
})
const isOwner = computed(() => view.value?.accessLevel === 'owner')
const picked = computed(() => !!view.value?.definition.picked)

/** The active tab in the shape the renderers take. */
const tabView = computed<ViewsTabView | null>(() => {
  const v = view.value
  const t = tab.value
  if (!v || !t) return null
  return {
    id: v.id,
    tabId: t.id,
    recordTypeKey: v.recordTypeKey,
    viewType: t.layout,
    definition: t.definition,
    picked: !!v.definition.picked
  }
})
const layout = computed(() => tab.value?.layout ?? null)
const isCustom = computed(() => !!tab.value?.definition.columns)
// The feed belongs to the tab on screen; a poll for the previous tab can't
// render under the new one.
const tabRecords = computed(() =>
  records.value && records.value.tabId === tab.value?.id ? records.value : null)

// A board's cards that are the viewer's, which its Mine switch makes stand out.
const { mine: mineOn, set: setMine } = useViewsMine()
const mineCount = computed(() =>
  layout.value === 'kanban' && tabRecords.value?.mine ? tabRecords.value.items.filter(i => i.mine).length : 0)

// --- record details ---------------------------------------------------------

// The open card rides in the URL (?card=), so coming back to the view (from
// a record its description links to, say) shows it again. An embedded panel
// keeps it to itself, like its tab, unless the page asks for it (cardInUrl).
const CARD_ID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const embeddedRecordId = ref<string | null>(null)
const routeRecordId = computed(() =>
  typeof route.query.card === 'string' && CARD_ID_RE.test(route.query.card) ? route.query.card : null)
const cardInRoute = computed(() => !props.embedded || props.cardInUrl)
const openRecordId = computed<string | null>({
  get: () => cardInRoute.value ? routeRecordId.value : embeddedRecordId.value,
  set: (id) => {
    if (!cardInRoute.value) {
      embeddedRecordId.value = id
    } else if (id !== routeRecordId.value) {
      const query = { ...route.query }
      delete query.card
      router.replace({ query: id ? { ...query, card: id } : query })
    }
  }
})
// The record a board stands for can be of another type than its cards (a
// deliverable over its tasks).
const openTypeKey = computed(() => {
  const v = view.value
  if (v?.recordId && v.recordType && openRecordId.value === v.recordId) return v.recordType
  return v?.recordTypeKey ?? ''
})
// Opening another view from the details (a card's subtasks board) closes them.
watch(viewId, () => {
  embeddedRecordId.value = null
})

// --- favorites --------------------------------------------------------------

const { ensure: ensureFavorites, isFavorite, toggle: toggleFavorite } = useViewsFavorites()
onMounted(ensureFavorites)
const boardFavorite = computed(() => !!view.value?.recordId && isFavorite('board', view.value.recordId))

// A stored view's own star, and its pin for everyone (people with views.pin, on views open to Everyone).
const { ensure: ensureShelf, shelf, isStarred, isPinned, toggleStar, togglePin } = useViewsShelf()
onMounted(ensureShelf)
const shelfView = computed(() => view.value && !view.value.builtIn && !props.embedded ? view.value : null)
const viewStarred = computed(() => !!shelfView.value && isStarred(shelfView.value.id))
const viewPinned = computed(() => !!shelfView.value && isPinned(shelfView.value.id))
const canPinView = computed(() => !!shelfView.value && shelf.value.canPin && (shelfView.value.visibility === 'org' || viewPinned.value))

// The board's address as one token: the record, the trail's starting view and
// how many records it runs through, and the open tab.
async function copyBoardLink() {
  const v = view.value
  if (!v?.recordId) return
  const tabIndex = v.tabs.findIndex(t => t.id === route.query.tab)
  const token = viewsBoardLinkToken({
    recordId: v.recordId,
    from: fromViewId.value,
    depth: pathIds.value.length,
    tab: tabIndex > 0 ? tabIndex : null
  })
  const href = router.resolve(viewsPath(`/subtasks/${token}`)).href
  try {
    await navigator.clipboard.writeText(new URL(href, window.location.origin).href)
    toast.add({ title: 'Link copied', color: 'success' })
  } catch {
    toast.add({ title: 'Copy failed — copy the address bar instead', color: 'warning' })
  }
}

// A card added on screen carries a local id until the server creates it.
const PENDING_ID_PREFIX = 'pending-'
let pendingSeq = 0
const isPendingId = (id: string) => id.startsWith(PENDING_ID_PREFIX)

function openCard(id: string) {
  if (!isPendingId(id)) openRecordId.value = id
}

// Writes a value onto a card as the feed will bring it back, moving the card
// to its new column when the field is the tab's grouping.
function setCardValue(item: ViewsBoardItem, field: RecordsFieldSetting, value: unknown) {
  viewsSetItemValue(item, field, value)
  if (!isCustom.value && groupFieldDef.value?.key === field.key) item.groupValues = viewsGroupKeys(value)
}

// --- moves ------------------------------------------------------------------

const groupFieldDef = computed(() =>
  tab.value?.definition.groupField
    ? allFields.value.find(f => f.key === tab.value!.definition.groupField) ?? null
    : null)

// Mirrors the server's drag rules (move for single-value and user fields
// and a record's parent, add for multi-selects, tags and other connections)
// so the tab shows the card
// where it was dropped before the API round-trip confirms it.
function applyOptimisticMove(payload: ViewsMovePayload) {
  const recs = tabRecords.value
  if (!recs) return
  const { recordId, fromColumn, toColumn, columnOrder } = payload

  const field = groupFieldDef.value
  const leavesSource = isCustom.value || !field || viewsDragMode(field) === 'move' || toColumn === ''
  const keepsOrder = dropKeepsOrder(payload)
  const keys = generateNKeysBetween(null, null, columnOrder.length)
  const inOrder = new Set(columnOrder)
  const placements = recs.placements.filter((p) => {
    if (keepsOrder && p.columnKey === toColumn && inOrder.has(p.recordId)) return false
    if (p.recordId !== recordId) return true
    // The moved card sheds its source placement (own-column boards shed
    // all); an add-mode drag keeps it in the column it came from.
    if (isCustom.value) return false
    return !leavesSource || p.columnKey !== fromColumn
  })
  if (keepsOrder) {
    columnOrder.forEach((id, i) => {
      placements.push({ recordId: id, columnKey: toColumn, rank: keys[i]! })
    })
  }
  recs.placements = placements

  if (!isCustom.value && field) {
    const item = recs.items.find(i => i.id === recordId)
    if (item) {
      const single = field.kind === 'key_select' || (field.kind === 'user_select' && !field.multiple)
      const current = item.groupValues ?? []
      if (single) {
        item.groupValues = toColumn === '' ? [] : [toColumn]
      } else if (leavesSource) {
        const next = current.filter(v => v !== fromColumn)
        if (toColumn !== '' && !next.includes(toColumn)) next.push(toColumn)
        item.groupValues = next
      } else if (!current.includes(toColumn)) {
        item.groupValues = [...current, toColumn]
      }
    }
  }
}

// A board of the records under one record, sorted Manually, shows their
// shared order, which people who can edit that record change by dragging.
// A board with too many cards opens the tab's filter from its message.
const filterBar = ref<{ openFilter: () => void } | null>(null)

const reordersShared = computed(() => {
  const t = tab.value
  if (!view.value?.canOrder || !t) return false
  const field = t.recordSort?.field ?? t.definition.sort?.field
  return field === VIEWS_MANUAL_SORT
})

// Whether the server keeps the order a drop shows: own columns and an
// ungrouped list always do; the order set under a record when the caller
// can change it or the card stays in its column; any other grouped tab's
// order only for its editors. Otherwise the card takes its place by the
// tab's sort.
function dropKeepsOrder(payload: ViewsMovePayload): boolean {
  if (isCustom.value || !groupFieldDef.value) return true
  const t = tab.value
  const sharedOrder = !!view.value?.recordId && (t?.recordSort?.field ?? t?.definition.sort?.field) === VIEWS_MANUAL_SORT
  if (sharedOrder) return reordersShared.value || payload.fromColumn === payload.toColumn
  return canEditDefinition.value
}

// A closed status option, or a custom board column labelled "Done".
function isDoneColumn(key: string) {
  const custom = tab.value?.definition.columns
  if (custom) return custom.find(c => c.key === key)?.label.trim().toLowerCase() === 'done'
  const field = groupFieldDef.value
  return field?.column === 'status' && !!field.options?.[key]?.closed
}

async function onMove(payload: ViewsMovePayload) {
  if (isPendingId(payload.recordId)) return
  // Reordering within a column and moving between columns of one of the
  // view's own fields are view state, which view-only access can't change.
  if (!canEditDefinition.value && !reordersShared.value && payload.fromColumn === payload.toColumn) return
  if (!canEditDefinition.value && groupFieldDef.value && viewsIsViewField(groupFieldDef.value)) return
  // Cards not created yet hold their place on screen but aren't the server's to order.
  const columnOrder = payload.columnOrder.filter(id => !isPendingId(id))
  try {
    let saved = false
    await optimistic(
      () => applyOptimisticMove(payload),
      async () => (saved = (await shareConfirm(confirmShare => move({ ...payload, columnOrder, confirmShare }))) !== undefined)
    )
    if (saved && payload.fromColumn !== payload.toColumn && isDoneColumn(payload.toColumn)) fireConfetti()
  } catch (err) {
    toast.add({ color: 'error', title: recordsErrorMessage(err, 'Move failed') })
  }
}

// --- quick add --------------------------------------------------------------

async function onQuickAdd({ columnKey, name, values }: { columnKey: string, name: string, values?: Record<string, unknown> }) {
  const v = view.value
  const t = tab.value
  if (!v || !t) return
  try {
    // The new record takes the values the view's and tab's filters pin, so it
    // shows up on the tab it was added from.
    const pinnedValues: Record<string, unknown> = {
      ...viewsFilterPrefill([v.definition.filter, t.definition.filter], allFields.value, myUserId.value),
      ...values,
      name
    }
    const field = groupFieldDef.value
    if (!isCustom.value && field) {
      const single = field.kind === 'key_select' || (field.kind === 'user_select' && !field.multiple)
      // A record has one parent, so the column replaces the one the filters pinned.
      const pinned = field.hierarchy !== 'parent' && Array.isArray(pinnedValues[field.key]) ? pinnedValues[field.key] as unknown[] : []
      // "No value" is a value: an explicit null keeps the type's default
      // (a task's "open") from putting the new record in another column.
      if (columnKey !== '') pinnedValues[field.key] = single ? columnKey : [...new Set([...pinned, columnKey])]
      else if (single) pinnedValues[field.key] = null
      else delete pinnedValues[field.key]
    }
    // Values of the view's own fields go to the view, not the record.
    const recordFields: Record<string, unknown> = {}
    const viewValues: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(pinnedValues)) {
      if (key.startsWith(VIEWS_FIELD_KEY_PREFIX)) {
        if (value !== null) viewValues[key] = value
      } else {
        recordFields[key] = value
      }
    }
    const pendingId = `${PENDING_ID_PREFIX}${++pendingSeq}`
    await optimistic(
      () => addPendingCard(pendingId, columnKey, recordFields, viewValues),
      async () => {
        const id = await createCard(columnKey, recordFields, viewValues)
        if (!id) return false
        settlePendingCard(pendingId, id)
        return true
      }
    )
  } catch (err) {
    toast.add({ color: 'error', title: recordsErrorMessage(err, 'Failed to create the record') })
  }
}

// Creates the record a quick-add names; resolves to its id, or null when
// the person declined to share it.
async function createCard(columnKey: string, recordFields: Record<string, unknown>, viewValues: Record<string, unknown>): Promise<string | null> {
  const v = view.value
  const t = tab.value
  if (!v || !t) return null
  if (picked.value) {
    const created = await shareConfirm(confirmShare => $fetch<{ id: string }>(`/api/views/${v.id}/cards`, {
      method: 'POST',
      body: {
        fields: recordFields,
        viewValues,
        confirmShare,
        tabId: t.id,
        columnKey: isCustom.value ? columnKey : undefined
      }
    }))
    return created?.id ?? null
  }
  const created = await shareConfirm(confirmShare => $fetch<{ id: string }>(`/api/records/entries/${v.recordTypeKey}`, {
    method: 'POST',
    body: { fields: recordFields, confirmShare }
  }))
  if (!created) return null
  if (Object.keys(viewValues).length > 0 && canEditDefinition.value) {
    await $fetch(`/api/views/${v.id}/values/${created.id}`, { method: 'PATCH', body: { values: viewValues } })
  }
  if (isCustom.value && columnKey !== '') {
    // Own columns on a view of every matching record: the new card's
    // column is its placement, at the end of the column it was added from.
    const inColumn = (tabRecords.value?.placements ?? [])
      .filter(p => p.columnKey === columnKey && p.recordId !== created.id && !isPendingId(p.recordId))
      .sort((a, b) => (a.rank ?? '') < (b.rank ?? '') ? -1 : (a.rank ?? '') > (b.rank ?? '') ? 1 : 0)
      .map(p => p.recordId)
    await move({ recordId: created.id, fromColumn: null, toColumn: columnKey, columnOrder: [...inColumn, created.id] })
  }
  return created.id
}

// A quick-added card shows where the server will put it: under its grouping
// value, or at the end of its own column (or of a hand-picked list), with
// the values it's created with. Links show once the feed brings their names.
function addPendingCard(id: string, columnKey: string, recordFields: Record<string, unknown>, viewValues: Record<string, unknown>) {
  const recs = tabRecords.value
  const t = tab.value
  if (!recs || !t) return
  const now = new Date().toISOString()
  const status = fields.value.find(f => f.column === 'status')
  const item: ViewsBoardItem = {
    id,
    name: '',
    status: typeof status?.default === 'string' ? status.default : null,
    createdAt: now,
    updatedAt: now,
    closedAt: null,
    assignedTo: [],
    data: {},
    fields: {},
    viewValues: { ...viewValues },
    pending: true
  }
  for (const field of allFields.value) {
    if (field.key in recordFields && field.kind !== 'connection') viewsSetItemValue(item, field, recordFields[field.key])
  }
  item.name = String(recordFields.name ?? '')
  const group = groupFieldDef.value
  if (!isCustom.value && group) {
    item.groupValues = viewsGroupKeys(viewsIsViewField(group) ? viewValues[group.key] : recordFields[group.key])
  }
  recs.items.push(item)
  recs.total += 1

  const ownColumn = isCustom.value && columnKey !== ''
  const pickedList = picked.value && t.layout === 'list' && !t.definition.groupField
  if (ownColumn || pickedList) {
    const ranks = recs.placements.filter(p => p.columnKey === columnKey && p.rank).map(p => p.rank!).sort()
    let rank: string | null = null
    try {
      rank = generateKeyBetween(ranks[ranks.length - 1] ?? null, null)
    } catch {
      // Unranked, it still sits after every ranked card in the column.
    }
    recs.placements.push({ recordId: id, columnKey, rank })
  }
}

// The created record takes over the pending card, so it can be opened and
// dragged before the feed comes back.
function settlePendingCard(pendingId: string, id: string) {
  const recs = tabRecords.value
  if (!recs) return
  const item = recs.items.find(i => i.id === pendingId)
  if (item) {
    item.id = id
    delete item.pending
  }
  for (const p of recs.placements) {
    if (p.recordId === pendingId) p.recordId = id
  }
}

// --- list checkbox ----------------------------------------------------------

// Types with exactly one closed status get a done checkbox; unticking goes
// back to the status field's default, else its first open option.
const doneStatus = computed(() => {
  const status = fields.value.find(f => f.column === 'status')
  if (!status?.options) return null
  const options = Object.entries(status.options).filter(([, o]) => !o.deleted)
  const closed = options.filter(([, o]) => o.closed)
  if (closed.length !== 1) return null
  const open = options.filter(([, o]) => !o.closed)
  const fallback = typeof status.default === 'string' && open.some(([k]) => k === status.default)
    ? status.default
    : open[0]?.[0]
  if (!fallback) return null
  return { done: closed[0]![0], reopen: fallback }
})

async function onToggleDone({ recordId, done }: { recordId: string, done: boolean }) {
  const v = view.value
  const statuses = doneStatus.value
  const statusField = fields.value.find(f => f.column === 'status')
  if (!v || !statuses || !statusField || isPendingId(recordId)) return
  const value = done ? statuses.done : statuses.reopen
  try {
    await optimistic(() => {
      const item = tabRecords.value?.items.find(i => i.id === recordId)
      if (item) setCardValue(item, statusField, value)
    }, async () => {
      await $fetch(`/api/records/entries/${v.recordTypeKey}/${recordId}`, {
        method: 'PATCH',
        body: { fields: { status: value } }
      })
      return true
    })
  } catch (err) {
    toast.add({ color: 'error', title: recordsErrorMessage(err, 'Failed to update the record') })
  }
}

// A field set from a card: the record's own fields go to the record, the
// view's own to the view. A connection changes by the links added and
// removed, so links the viewer can't see on the card stay; a parent is
// replaced, since a record has one.
function connectionChanges(previous: unknown, next: unknown) {
  const ids = (list: unknown) => new Set(Array.isArray(list)
    ? list.map(v => String(v && typeof v === 'object' ? (v as { id: unknown }).id : v))
    : [])
  const was = ids(previous)
  const now = ids(next)
  return {
    values: [
      ...[...now].filter(id => !was.has(id)).map(value => ({ value })),
      ...[...was].filter(id => !now.has(id)).map(value => ({ value, delete: true }))
    ]
  }
}

async function onSetField({ recordId, field, value, previous }: { recordId: string, field: RecordsFieldSetting, value: unknown, previous: unknown }) {
  const v = view.value
  if (!v || isPendingId(recordId)) return
  try {
    await optimistic(() => {
      const item = tabRecords.value?.items.find(i => i.id === recordId)
      if (item) setCardValue(item, field, value)
    }, async () => {
      if (viewsIsViewField(field)) {
        await $fetch(`/api/views/${v.id}/values/${recordId}`, { method: 'PATCH', body: { values: { [field.key]: value } } })
        return true
      }
      const linkChanges = field.kind === 'connection' && field.hierarchy !== 'parent'
      const fields = { [field.key]: linkChanges ? connectionChanges(previous, value) : value }
      const saved = await shareConfirm(confirmShare => $fetch(`/api/records/entries/${v.recordTypeKey}/${recordId}`, {
        method: 'PATCH',
        body: { fields, ...(confirmShare ? { confirmShare: true } : {}) }
      }))
      return saved !== undefined
    })
  } catch (err) {
    toast.add({ color: 'error', title: recordsErrorMessage(err, `Failed to update ${field.label}`) })
  }
}

// --- calendar ---------------------------------------------------------------

// A record dragged to another day (or out of the Unscheduled tray) takes its
// new dates at once; the record's own fields go to the record, the view's
// own to the view.
async function onReschedule({ recordId, values }: { recordId: string, values: Record<string, unknown> }) {
  const v = view.value
  const recs = tabRecords.value
  if (!v || !recs || isPendingId(recordId)) return
  const recordFields: Record<string, unknown> = {}
  const viewValues: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(values)) {
    if (key.startsWith(VIEWS_FIELD_KEY_PREFIX)) viewValues[key] = value
    else recordFields[key] = value
  }
  if (Object.keys(viewValues).length > 0 && !canEditDefinition.value) {
    toast.add({ color: 'error', title: 'You can\'t change this view\'s own fields' })
    return
  }
  try {
    await optimistic(() => {
      const fromTray = recs.unscheduled?.items.find(i => i.id === recordId)
      const item = recs.items.find(i => i.id === recordId) ?? fromTray
      if (item) {
        item.data = { ...item.data, ...recordFields }
        if (Object.keys(viewValues).length > 0) item.viewValues = { ...item.viewValues, ...viewValues }
      }
      if (fromTray && recs.unscheduled) {
        recs.unscheduled.items = recs.unscheduled.items.filter(i => i.id !== recordId)
        recs.unscheduled.total = Math.max(0, recs.unscheduled.total - 1)
        recs.items.push(fromTray)
      }
    }, async () => {
      if (Object.keys(recordFields).length > 0) {
        await $fetch(`/api/records/entries/${v.recordTypeKey}/${recordId}`, { method: 'PATCH', body: { fields: recordFields } })
      }
      if (Object.keys(viewValues).length > 0) {
        await $fetch(`/api/views/${v.id}/values/${recordId}`, { method: 'PATCH', body: { values: viewValues } })
      }
      return true
    })
  } catch (err) {
    toast.add({ color: 'error', title: recordsErrorMessage(err, 'Failed to change the date') })
  }
}

// --- connection columns -----------------------------------------------------

// A connection-grouped board's columns are records of the target type, so a
// new column is a new target record (the records create route checks the
// caller may create one).
async function onAddTargetColumn(label: string) {
  const target = groupFieldDef.value?.target
  if (!target) return
  try {
    await $fetch(`/api/records/entries/${target}`, { method: 'POST', body: { fields: { name: label } } })
    await refreshRecords()
  } catch (err) {
    toast.add({ color: 'error', title: recordsErrorMessage(err, 'Failed to add the column') })
  }
}

// --- hand-picked records ----------------------------------------------------

const addCardColumn = ref<string | null>(null)

// A card created on this view (and on no other) is deleted, after a confirm;
// any other card only comes off the view.
async function onRemoveCard(recordId: string) {
  const v = view.value
  if (!v || isPendingId(recordId)) return
  const card = tabRecords.value?.items.find(i => i.id === recordId)
  if (card?.ownCard) {
    if (!await confirmAction({ title: `Delete "${card.name}"?`, confirmLabel: 'Delete', color: 'error' })) return
  }
  try {
    await optimistic(() => takeCardOff(recordId), async () => {
      await $fetch(`/api/views/${v.id}/cards/${recordId}`, {
        method: 'DELETE',
        query: card?.ownCard ? { record: 'delete' } : undefined
      })
      return true
    })
  } catch (err) {
    toast.add({ color: 'error', title: recordsErrorMessage(err, card?.ownCard ? 'Failed to delete the card' : 'Failed to remove the record') })
  }
}

function takeCardOff(recordId: string) {
  const recs = tabRecords.value
  if (!recs) return
  recs.items = recs.items.filter(i => i.id !== recordId)
  recs.placements = recs.placements.filter(p => p.recordId !== recordId)
  recs.total = Math.max(0, recs.total - 1)
}

// --- card menu ----------------------------------------------------------------

// A card's right-click actions: copy its link, add it to or remove it from
// the caller's favorites, duplicate it (for people who can add cards here),
// and delete it. On a hand-picked view the last is its remove button's
// action; elsewhere it deletes the record, which takes the type's delete
// permission.
function cardMenu(item: ViewsBoardItem): ViewsCardMenuItem[][] {
  if (isPendingId(item.id)) return []
  const actions: ViewsCardMenuItem[] = [{ label: 'Copy link', icon: 'i-lucide-link', onSelect: () => copyCardLink(item.id) }]
  const v = view.value
  if (v) {
    actions.push({
      label: isFavorite('card', item.id) ? 'Remove from favorites' : 'Add to favorites',
      icon: 'i-lucide-star',
      onSelect: () => toggleFavorite('card', item.id, v.id)
    })
  }
  if (canCreate.value) actions.push({ label: 'Duplicate', icon: 'i-lucide-copy', onSelect: () => duplicateCard(item) })
  let remove: ViewsCardMenuItem | null = null
  if (picked.value) {
    if (canEditDefinition.value) {
      remove = item.ownCard
        ? { label: 'Delete card', icon: 'i-lucide-trash-2', color: 'error', onSelect: () => onRemoveCard(item.id) }
        : { label: 'Remove from view', icon: 'i-lucide-x', onSelect: () => onRemoveCard(item.id) }
    }
  } else if (typeInfo.value?.canDelete) {
    remove = { label: 'Delete card', icon: 'i-lucide-trash-2', color: 'error', onSelect: () => deleteCard(item) }
  }
  return remove ? [actions, [remove]] : [actions]
}
provide(VIEWS_CARD_MENU_KEY, cardMenu)

// The address opening the card gives; an embedded panel links to the full view,
// unless its page keeps the card in its own URL.
async function copyCardLink(id: string) {
  const v = view.value
  if (!v) return
  const to = props.embedded && !props.cardInUrl
    ? { path: viewsPath(viewsViewPath(v.id)), query: { tab: tab.value?.id, card: id } }
    : { path: route.path, query: { ...route.query, card: id } }
  try {
    await navigator.clipboard.writeText(new URL(router.resolve(to).href, window.location.origin).href)
    toast.add({ title: 'Link copied', color: 'success' })
  } catch {
    toast.add({ title: 'Copy failed — open the card and copy its address', color: 'warning' })
  }
}

// The copy shows at once, dimmed, where the server puts it: right after the
// card wherever someone placed the card by hand, else with the newest cards.
async function duplicateCard(item: ViewsBoardItem) {
  const v = view.value
  if (!v || isPendingId(item.id)) return
  const pendingId = `${PENDING_ID_PREFIX}${++pendingSeq}`
  let copyId = null as string | null
  try {
    await optimistic(
      () => addPendingCopy(pendingId, item),
      async () => {
        const res = await $fetch<{ id: string }>(`/api/views/${v.id}/cards/${item.id}/duplicate`, { method: 'POST' })
        settlePendingCard(pendingId, res.id)
        copyId = res.id
        return true
      }
    )
  } catch (err) {
    toast.add({ color: 'error', title: recordsErrorMessage(err, 'Failed to duplicate the card') })
    return
  }
  if (copyId) {
    const id = copyId
    toast.add({ title: `Duplicated "${item.name}"`, color: 'success', actions: [{ label: 'Open', onClick: () => openCard(id) }] })
  }
}

// The copy as the server makes it: a closed status goes back to the
// default, and only the view's editors carry over its own values and places.
function addPendingCopy(id: string, item: ViewsBoardItem) {
  const recs = tabRecords.value
  if (!recs) return
  const now = new Date().toISOString()
  const copy: ViewsBoardItem = { ...JSON.parse(JSON.stringify(item)) as ViewsBoardItem, id, createdAt: now, updatedAt: now, closedAt: null, pending: true }
  if (picked.value) copy.ownCard = true
  if (!canEditDefinition.value) delete copy.viewValues
  const status = fields.value.find(f => f.column === 'status')
  if (status && copy.status && status.options?.[copy.status]?.closed) {
    setCardValue(copy, status, typeof status.default === 'string' ? status.default : null)
  }
  const at = reordersShared.value ? recs.items.findIndex(i => i.id === item.id) + 1 : recs.items.length
  recs.items.splice(at > 0 ? at : recs.items.length, 0, copy)
  recs.total += 1
  if (!canEditDefinition.value) return
  for (const p of recs.placements.filter(p => p.recordId === item.id)) {
    let rank: string | null = null
    if (p.rank !== null) {
      const after = p.rank
      const next = recs.placements
        .filter(q => q.columnKey === p.columnKey && q.rank !== null && q.rank > after)
        .map(q => q.rank!)
        .sort()[0] ?? null
      try {
        rank = generateKeyBetween(after, next)
      } catch {
        // Unranked, it sits after the column's ranked cards until the feed returns.
      }
    }
    recs.placements.push({ recordId: id, columnKey: p.columnKey, rank })
  }
}

// On a view of every matching record a card is its record: deleting it
// deletes the record, after the confirm its details' Delete asks.
async function deleteCard(item: ViewsBoardItem) {
  const v = view.value
  if (!v || isPendingId(item.id)) return
  const confirmed = await confirmAction({
    title: `Delete "${item.name}"?`,
    description: 'This permanently deletes the record and its timeline. It can\'t be undone.',
    confirmLabel: 'Delete',
    color: 'error'
  })
  if (!confirmed) return
  try {
    await optimistic(() => takeCardOff(item.id), async () => {
      // Widened to string: the typed-route template for this path unions in
      // GET-only siblings and rejects DELETE.
      const url: string = `/api/records/entries/${v.recordTypeKey}/${item.id}`
      await $fetch(url, { method: 'DELETE' })
      return true
    })
  } catch (err) {
    toast.add({ color: 'error', title: recordsErrorMessage(err, 'Failed to delete the card') })
  }
}

// --- view + tab updates -----------------------------------------------------

const saving = ref(false)

async function patchView(body: Record<string, unknown>, failure: string): Promise<boolean> {
  const v = view.value
  if (!v) return false
  saving.value = true
  try {
    await $fetch(`/api/views/${v.id}`, { method: 'PATCH', body })
    await refresh()
    return true
  } catch (err) {
    toast.add({ color: 'error', title: recordsErrorMessage(err, failure) })
    return false
  } finally {
    saving.value = false
  }
}

async function patchTab(body: Record<string, unknown>, failure: string, tabId = tab.value?.id): Promise<boolean> {
  const v = view.value
  if (!v || !tabId) return false
  saving.value = true
  try {
    await $fetch(`/api/views/${v.id}/tabs/${tabId}`, { method: 'PATCH', body })
    await refresh()
    return true
  } catch (err) {
    toast.add({ color: 'error', title: recordsErrorMessage(err, failure) })
    return false
  } finally {
    saving.value = false
  }
}

// The tab shows its new definition (columns, card fields, sort, filter) at
// once; the cards a new filter or sort brings come with the refetch.
async function patchTabDefinition(change: (definition: ViewsDefinition) => void, failure: string) {
  const v = view.value
  const t = tab.value
  if (!v || !t) return
  const definition: ViewsDefinition = structuredClone(toRaw(t.definition))
  change(definition)
  try {
    await optimistic(() => {
      t.definition = definition
    }, async () => {
      await $fetch(`/api/views/${v.id}/tabs/${t.id}`, { method: 'PATCH', body: { definition } })
      return true
    }, { view: true })
  } catch (err) {
    toast.add({ color: 'error', title: recordsErrorMessage(err, failure) })
  }
}

function onColumnsChange(columns: ViewsColumnDef[]) {
  patchTabDefinition((d) => {
    d.columns = columns
  }, 'Failed to update columns')
}

// The columns of field-grouped tabs keep one order per view and field, so
// every tab grouped by the field shows it; a card's board keeps the card's.
const canOrderColumns = computed(() => {
  const v = view.value
  if (!v) return false
  if (v.recordId) return !!v.canOrder
  return !v.builtIn && canEditDefinition.value
})
const columnPositions = computed(() => {
  const field = tab.value?.definition.groupField
  return field ? view.value?.columnOrder?.[field] : undefined
})

async function onPlaceColumn({ key, order }: { key: string, order: string[] }) {
  const v = view.value
  const field = tab.value?.definition.groupField
  if (!v || !field) return
  const { positions } = viewsPlaceColumn(v.columnOrder?.[field] ?? {}, order, key)
  try {
    await optimistic(() => {
      v.columnOrder = { ...v.columnOrder, [field]: positions }
    }, async () => {
      await $fetch(`/api/views/${v.id}/column-order`, { method: 'PUT', body: { field, key, order } })
      return true
    }, { view: true })
  } catch (err) {
    toast.add({ color: 'error', title: recordsErrorMessage(err, 'Failed to move the column') })
  }
}

const cardFieldsOpen = ref(false)

function onCardFieldsChange(layout: { cardFields: string[], cardConnections: Record<string, ViewsConnectionDisplay>, cardShowEmpty: string[] } | null) {
  patchTabDefinition((d) => {
    delete d.cardFields
    delete d.cardConnections
    delete d.cardShowEmpty
    if (layout) {
      d.cardFields = layout.cardFields
      if (Object.keys(layout.cardConnections).length > 0) d.cardConnections = layout.cardConnections
      if (layout.cardShowEmpty.length > 0) d.cardShowEmpty = layout.cardShowEmpty
    }
  }, 'Failed to update the fields')
}

// On a built-in board that uses its type's default card, people who manage
// record types change that default from here.
const schemaAdmin = useRecordsSchemaAdmin()
watch(() => view.value?.builtIn, (builtIn) => {
  if (builtIn) void schemaAdmin.ensureAccess()
}, { immediate: true })
const typeCardOpen = ref(false)
const canEditTypeCard = computed(() =>
  !!view.value?.builtIn && layout.value === 'kanban' && !!tabRecords.value && !tabRecords.value.card.custom
  && schemaAdmin.canManage.value === true && !!typeInfo.value && !typeInfo.value.orphan)
const typeCardLayout = computed<ViewsCardLayout>(() => {
  const card = typeInfo.value?.card
  if (!card) return { fields: tabRecords.value?.card.fields ?? [], connections: {}, custom: false }
  return { fields: card.fields, connections: card.connections ?? {}, custom: false, ...(card.showEmpty ? { showEmpty: card.showEmpty } : {}) }
})

async function onTypeCardChange(next: { cardFields: string[], cardConnections: Record<string, ViewsConnectionDisplay>, cardShowEmpty: string[] } | null) {
  const type = typeInfo.value
  if (!type) return
  const cover = type.card?.cover
  try {
    await schemaAdmin.updateType(type.key, {
      card: next
        ? { fields: next.cardFields, connections: next.cardConnections, showEmpty: next.cardShowEmpty, ...(cover ? { cover } : {}) }
        : null
    })
    await refreshRecords()
  } catch (err) {
    toast.add({ color: 'error', title: recordsErrorMessage(err, 'Failed to save the default card') })
  }
}

function onTabSort(next: { field: string, dir: 'asc' | 'desc' } | null) {
  patchTabDefinition((d) => {
    if (next) d.sort = next
    else delete d.sort
  }, 'Failed to save the sort order')
}

// The board of a record's children keeps its sort for that record.
async function onRecordSort(next: { field: string, dir: 'asc' | 'desc' } | null) {
  const v = view.value
  const t = tab.value
  if (!v || !t) return
  saving.value = true
  try {
    await $fetch(`/api/views/${v.id}/tabs/${t.id}/record-sort`, { method: 'PUT', body: { sort: next } })
    await refresh()
  } catch (err) {
    toast.add({ color: 'error', title: recordsErrorMessage(err, 'Failed to save the sort order') })
  } finally {
    saving.value = false
  }
}

// A card's board keeps its color rules for that card; other tabs keep their own.
const colorRules = computed<ViewsColorRule[]>(() =>
  (view.value?.recordId ? tab.value?.recordColors : tab.value?.definition.colors) ?? [])
const canEditColors = computed(() => {
  const v = view.value
  if (!v) return false
  if (v.recordId) return !!v.canOrder
  return !v.builtIn && canEditDefinition.value
})

async function onColors(rules: ViewsColorRule[]) {
  const v = view.value
  const t = tab.value
  if (!v || !t) return
  if (!v.recordId) {
    await patchTabDefinition((d) => {
      if (rules.length > 0) d.colors = rules
      else delete d.colors
    }, 'Failed to save the card colors')
    return
  }
  saving.value = true
  try {
    await $fetch(`/api/views/${v.id}/tabs/${t.id}/record-colors`, { method: 'PUT', body: { colors: rules } })
    await refresh()
  } catch (err) {
    toast.add({ color: 'error', title: recordsErrorMessage(err, 'Failed to save the card colors') })
  } finally {
    saving.value = false
  }
}

function onTabFilter(filter: RecordsFilterGroup | null) {
  patchTabDefinition((d) => {
    if (filter) d.filter = filter
    else delete d.filter
  }, 'Failed to save the filter')
}

const viewFilterOpen = ref(false)
// The record type's tags fields suggest the tags in use; the view's own take free text.
function tagSuggestUrl(fieldKey: string): string | null {
  if (!view.value || viewFields.value.some(f => f.key === fieldKey)) return null
  return `/api/records/entries/${view.value.recordTypeKey}/tags?field=${encodeURIComponent(fieldKey)}`
}

async function onViewFilter(filter: RecordsFilterGroup | null) {
  const saved = await patchView({ definition: { filter: filter ?? undefined } }, 'Failed to save the view filter')
  if (saved) viewFilterOpen.value = false
}

const groupFieldOpen = ref(false)
// Tabs whose grouping is a field — the only ones with a grouping field to repair.
const isFieldGrouped = computed(() =>
  (layout.value === 'kanban' && !isCustom.value) || (layout.value === 'list' && !!tab.value?.definition.groupField))

function onGroupFieldChange(groupField: string) {
  const t = tab.value
  if (!t) return
  // Keys of a deleted field can still sit in the rest of the definition and
  // would fail validation, taking the repair down with them.
  const definition = viewsPruneDefinition({ ...t.definition, groupField }, allFields.value)
  patchTab({ definition }, 'Failed to change the grouping field')
}

// --- tabs -------------------------------------------------------------------

const tabModalOpen = ref(false)
const tabModalTab = ref<ViewsTab | null>(null)

function openNewTab() {
  tabModalTab.value = null
  tabModalOpen.value = true
}

function openTabSettings(t: ViewsTab) {
  tabModalTab.value = t
  tabModalOpen.value = true
}

// Fresh custom-column boards of a hand-picked view start with the classic
// three columns; elsewhere they start with just the "No column" lane.
const DEFAULT_COLUMNS: ViewsColumnDef[] = [
  { key: 'todo', label: 'To do' },
  { key: 'doing', label: 'Doing' },
  { key: 'done', label: 'Done' }
]

function definitionFor(choice: ViewsTabChoice, base: ViewsDefinition): ViewsDefinition {
  const definition: ViewsDefinition = structuredClone(toRaw(base))
  delete definition.groupField
  delete definition.dateField
  delete definition.endField
  if (!choice.ownColumns) delete definition.columns
  if (choice.ownColumns && !definition.columns) definition.columns = picked.value ? DEFAULT_COLUMNS : []
  if (choice.groupField) definition.groupField = choice.groupField
  if (choice.dateField) definition.dateField = choice.dateField
  if (choice.endField) definition.endField = choice.endField
  return definition
}

async function onTabSave(choice: ViewsTabChoice) {
  const v = view.value
  if (!v) return
  const existing = tabModalTab.value
  if (existing) {
    const saved = await patchTab({
      name: choice.name,
      layout: choice.layout,
      definition: definitionFor(choice, existing.definition)
    }, 'Failed to save the tab', existing.id)
    if (saved) tabModalOpen.value = false
    return
  }
  saving.value = true
  try {
    const created = await $fetch<ViewsTab>(`/api/views/${v.id}/tabs`, {
      method: 'POST',
      body: { name: choice.name, layout: choice.layout, definition: definitionFor(choice, {}) }
    })
    await refresh()
    tabModalOpen.value = false
    selectTab(created.id)
  } catch (err) {
    toast.add({ color: 'error', title: recordsErrorMessage(err, 'Failed to add the tab') })
  } finally {
    saving.value = false
  }
}

async function deleteTab(t: ViewsTab) {
  const v = view.value
  if (!v) return
  if (!await confirmAction({ title: `Delete the "${t.name}" tab?`, confirmLabel: 'Delete', color: 'error' })) return
  try {
    await $fetch(`/api/views/${v.id}/tabs/${t.id}`, { method: 'DELETE' })
    if (tab.value?.id === t.id) {
      const rest = v.tabs.filter(x => x.id !== t.id)
      if (rest[0]) selectTab(rest[0].id)
    }
    await refresh()
  } catch (err) {
    toast.add({ color: 'error', title: recordsErrorMessage(err, 'Failed to delete the tab') })
  }
}

async function shiftTab(t: ViewsTab, by: -1 | 1) {
  const v = view.value
  if (!v) return
  const ids = v.tabs.map(x => x.id)
  const from = ids.indexOf(t.id)
  const to = from + by
  if (from < 0 || to < 0 || to >= ids.length) return
  ids.splice(from, 1)
  ids.splice(to, 0, t.id)
  const tabs = ids.map(id => v.tabs.find(x => x.id === id)!)
  try {
    await optimistic(() => {
      v.tabs = tabs
    }, async () => {
      await $fetch(`/api/views/${v.id}/tab-order`, { method: 'PUT', body: { tabIds: ids } })
      return true
    }, { view: true })
  } catch (err) {
    toast.add({ color: 'error', title: recordsErrorMessage(err, 'Failed to move the tab') })
  }
}

function tabMenu(t: ViewsTab) {
  const tabs = view.value?.tabs ?? []
  const index = tabs.findIndex(x => x.id === t.id)
  const main: Array<Record<string, unknown>> = [
    { label: 'Tab settings', icon: 'i-lucide-settings-2', onSelect: () => openTabSettings(t) }
  ]
  if (t.layout !== 'calendar') {
    main.push({
      label: t.layout === 'table' ? 'Table columns' : t.layout === 'list' ? 'Row fields' : 'Card fields',
      icon: 'i-lucide-list-checks',
      onSelect: () => {
        selectTab(t.id)
        cardFieldsOpen.value = true
      }
    })
  }
  const items: Array<Array<Record<string, unknown>>> = [main]
  const moves: Array<Record<string, unknown>> = []
  if (index > 0) moves.push({ label: 'Move left', icon: 'i-lucide-arrow-left', onSelect: () => shiftTab(t, -1) })
  if (index < tabs.length - 1) moves.push({ label: 'Move right', icon: 'i-lucide-arrow-right', onSelect: () => shiftTab(t, 1) })
  if (moves.length > 0) items.push(moves)
  if (tabs.length > 1) {
    items.push([{ label: 'Delete tab', icon: 'i-lucide-trash-2', color: 'error', onSelect: () => deleteTab(t) }])
  }
  return items
}

// --- header menu ------------------------------------------------------------

const renameOpen = ref(false)
const renameValue = ref('')
const renameIcon = ref<string | null>(null)
const deleteOpen = ref(false)
const deleting = ref(false)

function openRename() {
  renameValue.value = view.value?.name ?? ''
  renameIcon.value = view.value?.icon ?? null
  renameOpen.value = true
}
async function submitRename() {
  const name = renameValue.value.trim()
  if (!name) return
  const saved = await patchView(
    { name, icon: renameIcon.value },
    'Failed to rename the view'
  )
  if (saved) renameOpen.value = false
}

// --- leaving a shared view --------------------------------------------------

const { user } = useAuth()
const myUserId = computed<string | null>(() => (user.value as { id?: string } | null)?.id ?? null)
const leaveOpen = ref(false)
const leaving = ref(false)

async function leaveView() {
  const v = view.value
  const userId = myUserId.value
  if (!v || !userId || leaving.value) return
  leaving.value = true
  try {
    await $fetch(`/api/views/${v.id}/shares/${userId}`, { method: 'DELETE' })
    await navigateTo(viewsPath(''))
  } catch (err) {
    toast.add({ color: 'error', title: recordsErrorMessage(err, 'Failed to leave the view') })
    leaving.value = false
  }
}

async function deleteView() {
  const v = view.value
  if (!v || deleting.value) return
  deleting.value = true
  try {
    await $fetch(`/api/views/${v.id}`, { method: 'DELETE' })
    await navigateTo(viewsPath(''))
  } catch (err) {
    toast.add({ color: 'error', title: recordsErrorMessage(err, 'Failed to delete the view') })
    deleting.value = false
  }
}

const viewFilterCount = computed(() => recordsFilterRuleCount(view.value?.definition.filter))

// --- the view's own fields + copying ----------------------------------------

const fieldsOpen = ref(false)

// A private copy of this view's structure — fields, tabs, columns, filters —
// with no cards, opened straight away.
async function copyCurrentView() {
  const v = view.value
  if (!v) return
  try {
    const copy = await $fetch<{ id: string }>(`/api/views/${v.id}/copy`, { method: 'POST', body: {} })
    await navigateTo(viewsPath(`/${copy.id}`))
  } catch (err) {
    toast.add({ color: 'error', title: recordsErrorMessage(err, 'Failed to copy the view') })
  }
}

const menuItems = computed(() => {
  const items: Array<Array<Record<string, unknown>>> = []
  const main: Array<Record<string, unknown>> = []
  if (canEditDefinition.value) {
    main.push({ label: 'Rename & icon', icon: 'i-lucide-pencil', onSelect: openRename })
  }
  main.push({
    label: viewFilterCount.value > 0 ? `View filter · ${viewFilterCount.value}` : 'View filter',
    icon: 'i-lucide-list-filter',
    onSelect: () => {
      viewFilterOpen.value = true
    }
  })
  main.push({
    label: viewFields.value.length > 0 ? `Fields · ${viewFields.value.length}` : 'Fields',
    icon: 'i-lucide-text-cursor-input',
    onSelect: () => {
      fieldsOpen.value = true
    }
  })
  if (canEditTypeCard.value) {
    main.push({
      label: `Default ${typeInfo.value!.labelSingular.toLowerCase()} card`,
      icon: 'i-lucide-list-checks',
      onSelect: () => {
        typeCardOpen.value = true
      }
    })
  }
  if (canEditDefinition.value && isFieldGrouped.value) {
    main.push({
      label: 'Change grouping',
      icon: 'i-lucide-columns-3',
      onSelect: () => {
        groupFieldOpen.value = true
      }
    })
  }
  items.push(main)
  items.push([{ label: 'Copy view', icon: 'i-lucide-copy', onSelect: copyCurrentView }])
  if (isOwner.value) {
    items.push([{
      label: 'Delete view',
      icon: 'i-lucide-trash-2',
      color: 'error',
      onSelect: () => {
        deleteOpen.value = true
      }
    }])
  } else if (view.value?.sharedWithMe) {
    items.push([{
      label: 'Leave view',
      icon: 'i-lucide-log-out',
      color: 'error',
      onSelect: () => {
        leaveOpen.value = true
      }
    }])
  }
  return items
})
</script>

<template>
  <div
    class="flex flex-col overflow-hidden"
    :class="embedded
      ? 'min-h-96 rounded-lg border border-(--ui-border)'
      : 'h-[calc(100vh-57px)] -mx-4 sm:-mx-6 lg:-mx-8 -my-6 lg:-my-8'"
  >
    <header class="flex items-center gap-2 px-4 py-2 border-b border-(--ui-border) bg-(--ui-bg)">
      <template v-if="!embedded">
        <UButton
          icon="i-lucide-arrow-left"
          variant="ghost"
          color="neutral"
          size="sm"
          :aria-label="backLabel"
          :to="backTo"
        />
        <UIcon
          :name="view?.icon || VIEWS_LAYOUT_META[view?.tabs[0]?.layout ?? 'list'].icon"
          class="size-5 text-(--ui-text-muted) shrink-0"
        />
        <nav
          v-if="trail.length > 0"
          class="flex items-center gap-1 min-w-0 shrink text-sm text-(--ui-text-muted)"
          aria-label="Above this board"
        >
          <template
            v-for="crumb in trail"
            :key="crumb.id"
          >
            <NuxtLink
              :to="crumb.to"
              class="truncate max-w-40 hover:text-(--ui-text) hover:underline"
            >
              {{ crumb.name }}
            </NuxtLink>
            <UIcon
              name="i-lucide-chevron-right"
              class="size-4 shrink-0 text-(--ui-text-dimmed)"
            />
          </template>
        </nav>
        <h1 class="text-lg font-semibold truncate shrink-0 max-w-[30%]">
          <button
            v-if="view?.recordId"
            type="button"
            class="truncate max-w-full hover:underline"
            :title="`Open ${view.name}`"
            @click="openRecordId = view.recordId"
          >
            {{ view.name }}
          </button>
          <template v-else>
            {{ view?.name ?? '…' }}
          </template>
        </h1>
        <UTooltip
          v-if="view?.recordId"
          :text="boardFavorite ? 'Remove board from favorites' : 'Add board to favorites'"
        >
          <UButton
            icon="i-lucide-star"
            variant="ghost"
            :color="boardFavorite ? 'warning' : 'neutral'"
            size="sm"
            class="shrink-0"
            :aria-label="boardFavorite ? 'Remove board from favorites' : 'Add board to favorites'"
            :aria-pressed="boardFavorite"
            @click="toggleFavorite('board', view.recordId)"
          />
        </UTooltip>
        <UTooltip
          v-if="shelfView"
          :text="viewStarred ? 'Remove star' : 'Star'"
        >
          <UButton
            icon="i-lucide-star"
            variant="ghost"
            :color="viewStarred ? 'warning' : 'neutral'"
            size="sm"
            class="shrink-0"
            :aria-label="viewStarred ? 'Remove star' : 'Star'"
            :aria-pressed="viewStarred"
            @click="toggleStar(shelfView)"
          />
        </UTooltip>
        <UTooltip
          v-if="shelfView && canPinView"
          :text="viewPinned ? 'Unpin for everyone' : 'Pin for everyone'"
        >
          <UButton
            icon="i-lucide-pin"
            variant="ghost"
            :color="viewPinned ? 'primary' : 'neutral'"
            size="sm"
            class="shrink-0"
            :aria-label="viewPinned ? 'Unpin for everyone' : 'Pin for everyone'"
            :aria-pressed="viewPinned"
            @click="togglePin(shelfView)"
          />
        </UTooltip>
        <UTooltip
          v-if="view?.recordId"
          text="Copy link"
        >
          <UButton
            icon="i-lucide-link"
            variant="ghost"
            color="neutral"
            size="sm"
            class="shrink-0"
            aria-label="Copy link"
            @click="copyBoardLink"
          />
        </UTooltip>
        <UBadge
          v-if="view?.builtIn && !view.recordId"
          variant="subtle"
          color="neutral"
          size="sm"
          class="shrink-0"
        >
          Built-in
        </UBadge>
      </template>

      <nav
        v-if="view"
        class="flex items-center gap-1 ml-2 min-w-0 overflow-x-auto"
        aria-label="Tabs"
      >
        <div
          v-for="t in view.tabs"
          :key="t.id"
          class="flex items-center shrink-0 rounded-md"
          :class="t.id === tab?.id ? 'bg-(--ui-bg-elevated)' : ''"
        >
          <UButton
            :icon="VIEWS_LAYOUT_META[t.layout].icon"
            variant="ghost"
            :color="t.id === tab?.id ? 'primary' : 'neutral'"
            size="sm"
            :aria-current="t.id === tab?.id ? 'page' : undefined"
            @click="selectTab(t.id)"
          >
            {{ t.name }}
          </UButton>
          <UDropdownMenu
            v-if="canEditDefinition && t.id === tab?.id"
            :items="tabMenu(t)"
          >
            <UButton
              icon="i-lucide-chevron-down"
              variant="ghost"
              color="neutral"
              size="xs"
              :aria-label="`${t.name} tab options`"
            />
          </UDropdownMenu>
        </div>
        <UButton
          v-if="canEditDefinition"
          icon="i-lucide-plus"
          variant="ghost"
          color="neutral"
          size="sm"
          aria-label="Add tab"
          @click="openNewTab"
        />
      </nav>

      <span class="flex-1" />
      <UButton
        v-if="embedded && view"
        icon="i-lucide-external-link"
        variant="ghost"
        color="neutral"
        size="sm"
        :to="viewsPath(viewsViewPath(view.id))"
      >
        Open in Views
      </UButton>
      <ViewsShareMenu
        v-if="view && canEditDefinition"
        :view="view"
        @changed="refresh"
      />
      <UDropdownMenu
        v-if="menuItems.length > 0"
        :items="menuItems"
      >
        <UButton
          icon="i-lucide-ellipsis-vertical"
          variant="ghost"
          color="neutral"
          size="sm"
          aria-label="View options"
        />
      </UDropdownMenu>
    </header>

    <ViewsFilterBar
      v-if="view && tabView"
      ref="filterBar"
      v-model:q="q"
      :view="tabView"
      :view-definition="view.definition"
      :fields="allFields"
      :can-edit-definition="canEditDefinition"
      :record-sort="tab?.recordSort"
      :can-sort-record="!!view.canOrder"
      :manual-ordered="view.recordId ? tabRecords?.ordered : true"
      :color-rules="colorRules"
      :can-edit-colors="canEditColors"
      :saving="saving"
      :mine-count="mineCount"
      :mine="mineOn"
      @update:mine="setMine"
      @definition-filter="onTabFilter"
      @definition-sort="onTabSort"
      @record-sort="onRecordSort"
      @colors="onColors"
    />

    <UAlert
      v-if="error"
      color="error"
      :title="error"
      class="m-4"
    />

    <div
      v-else-if="tabRecords?.groupFieldMissing"
      class="grid place-items-center flex-1 text-(--ui-text-muted)"
    >
      <div class="text-center max-w-sm space-y-3">
        <UIcon
          name="i-lucide-columns-3"
          class="size-10 opacity-50"
        />
        <p class="text-sm">
          This tab's grouping field no longer exists on the record type.
          <template v-if="canEditDefinition">
            Pick a new grouping field to bring it back.
          </template>
        </p>
        <UButton
          v-if="canEditDefinition"
          icon="i-lucide-columns-3"
          @click="groupFieldOpen = true"
        >
          Choose a grouping field
        </UButton>
      </div>
    </div>

    <div
      v-else-if="tabRecords?.dateFieldMissing"
      class="grid place-items-center flex-1 text-(--ui-text-muted)"
    >
      <div class="text-center max-w-sm space-y-3">
        <UIcon
          name="i-lucide-calendar-x"
          class="size-10 opacity-50"
        />
        <p class="text-sm">
          This calendar's date field no longer exists.
          <template v-if="canEditDefinition">
            Pick another date field to bring it back.
          </template>
        </p>
        <UButton
          v-if="canEditDefinition && tab"
          icon="i-lucide-calendar"
          @click="openTabSettings(tab)"
        >
          Choose a date field
        </UButton>
      </div>
    </div>

    <div
      v-else
      class="flex-1 min-h-0 p-4"
    >
      <UAlert
        v-if="layout === 'calendar' && tabRecords?.truncated"
        color="warning"
        variant="subtle"
        icon="i-lucide-triangle-alert"
        :title="`Showing ${tabRecords.items.length} of ${tabRecords.total} records — add filters to narrow the view.`"
        class="mb-3"
      />

      <div
        v-if="layout === 'kanban' && tabRecords?.tooMany"
        class="grid place-items-center h-full text-(--ui-text-muted)"
      >
        <div class="text-center max-w-sm space-y-3">
          <UIcon
            name="i-lucide-list-filter"
            class="size-10 opacity-50"
          />
          <p class="text-base font-medium text-(--ui-text-highlighted)">
            {{ tabRecords.total.toLocaleString() }} cards is too many for a board
          </p>
          <p class="text-sm">
            A board shows up to {{ VIEWS_BOARD_CAP }} cards.
            {{ canEditDefinition ? 'Add a filter to narrow it down.' : 'Search to narrow it down.' }}
          </p>
          <UButton
            v-if="canEditDefinition"
            icon="i-lucide-list-filter"
            @click="filterBar?.openFilter()"
          >
            Add a filter
          </UButton>
        </div>
      </div>

      <ViewsKanbanBoard
        v-else-if="layout === 'kanban' && tabView && tabRecords"
        :view="tabView"
        :records="tabRecords"
        :fields="allFields"
        :can-edit-definition="canEditDefinition"
        :can-create="canCreate"
        :column-order="columnPositions"
        :can-order-columns="canOrderColumns"
        :mine="mineOn && mineCount > 0"
        @move="onMove"
        @open="openCard"
        @quick-add="onQuickAdd"
        @add-existing="addCardColumn = $event"
        @columns-change="onColumnsChange"
        @place-column="onPlaceColumn"
        @add-target-column="onAddTargetColumn"
        @remove-card="onRemoveCard"
        @set-field="onSetField"
        @dragstart="beginDrag"
        @dragend="endDrag"
      />

      <div
        v-else-if="layout === 'list' && tabView && tabRecords"
        class="h-full flex flex-col gap-2"
      >
        <div
          v-if="picked"
          class="flex justify-end"
        >
          <UButton
            icon="i-lucide-plus"
            variant="outline"
            color="neutral"
            size="sm"
            @click="addCardColumn = ''"
          >
            Add existing
          </UButton>
        </div>
        <ViewsListView
          class="flex-1 min-h-0"
          :view="tabView"
          :records="tabRecords"
          :fields="allFields"
          :can-create="canCreate"
          :done-status="doneStatus"
          :has-more="tabRecords.truncated"
          :column-order="columnPositions"
          :can-order-sections="canOrderColumns"
          @move="onMove"
          @place-column="onPlaceColumn"
          @open="openCard"
          @quick-add="onQuickAdd"
          @toggle-done="onToggleDone"
          @load-more="loadMore"
          @dragstart="beginDrag"
          @dragend="endDrag"
        />
      </div>

      <ViewsTableView
        v-else-if="layout === 'table' && tabView && tabRecords"
        v-model:page="page"
        :view="tabView"
        :records="tabRecords"
        :fields="allFields"
        :sort="sort"
        :dir="dir"
        :page-size="pageSize"
        :pending="pending"
        :can-create="canCreate"
        @toggle-sort="(field: string) => {
          if (sort === field) dir = dir === 'asc' ? 'desc' : 'asc'
          else { sort = field; dir = 'asc' }
        }"
        @open="openCard"
        @quick-add="onQuickAdd({ columnKey: '', name: $event })"
      />

      <ViewsCalendarView
        v-else-if="layout === 'calendar' && tabView && tabRecords"
        v-model:month="calendarMonth"
        :view="tabView"
        :records="tabRecords"
        :fields="allFields"
        :days="calendarDays"
        :can-create="canCreate"
        :done-status="doneStatus"
        @open="openCard"
        @quick-add="onQuickAdd({ columnKey: '', ...$event })"
        @reschedule="onReschedule"
        @dragstart="beginDrag"
        @dragend="endDrag"
      />
    </div>

    <ViewsRecordDetails
      v-if="view"
      v-model:record-id="openRecordId"
      :type-key="openTypeKey"
      :view-id="view.id"
      :view-name="view.name"
      :view-fields="viewFields"
      :view-values="(tabRecords?.items.find(i => i.id === openRecordId) ?? tabRecords?.unscheduled?.items.find(i => i.id === openRecordId))?.viewValues"
      :can-edit-view="canEditDefinition"
      @changed="refreshRecords"
    />

    <ViewsFieldsModal
      v-if="view"
      v-model:open="fieldsOpen"
      :view-id="view.id"
      :fields="view.definition.fields ?? []"
      :readonly="!isOwner"
      @changed="refresh"
    />

    <ViewsAddCardModal
      v-if="tabView"
      v-model:column-key="addCardColumn"
      :view="tabView"
      :on-board="tabRecords ? tabRecords.items.map(i => i.id) : []"
      @added="refreshRecords"
    />

    <ViewsCardFieldsModal
      v-if="tabView && tabRecords"
      v-model:open="cardFieldsOpen"
      :view="tabView"
      :fields="allFields"
      :layout="tabRecords.card"
      @save="onCardFieldsChange"
    />

    <ViewsCardFieldsModal
      v-if="tabView && tabRecords && canEditTypeCard"
      v-model:open="typeCardOpen"
      :view="tabView"
      :fields="allFields"
      :layout="typeCardLayout"
      :type-default="{ label: typeInfo!.labelSingular, labelPlural: typeInfo!.label, resettable: !typeInfo!.custom }"
      @save="onTypeCardChange"
    />

    <ViewsGroupFieldModal
      v-if="tabView && isFieldGrouped"
      v-model:open="groupFieldOpen"
      :view="tabView"
      :fields="allFields"
      @save="onGroupFieldChange"
    />

    <ViewsTabModal
      v-if="view"
      v-model:open="tabModalOpen"
      :tab="tabModalTab"
      :fields="allFields"
      :saving="saving"
      @save="onTabSave"
    />

    <RecordsFilterModal
      v-if="view"
      v-model:open="viewFilterOpen"
      :title="isOwner ? 'Filter for every tab' : 'This view\'s filter'"
      :fields="allFields"
      :filter="view.definition.filter ?? null"
      :readonly="!isOwner"
      :tag-suggest-url="tagSuggestUrl"
      :saving="saving"
      @save="onViewFilter"
    />

    <UModal v-model:open="renameOpen">
      <template #content>
        <form
          class="p-6 space-y-4"
          @submit.prevent="submitRename"
        >
          <h2 class="text-lg font-semibold">
            Name & icon
          </h2>
          <UFormField
            label="Name"
            required
          >
            <UInput
              v-model="renameValue"
              autofocus
              class="w-full"
            />
          </UFormField>
          <UFormField
            label="Icon"
            help="Shown in the views list and this view's header. Leave empty for the default."
          >
            <IconPicker v-model="renameIcon" />
          </UFormField>
          <div class="flex gap-2 justify-end">
            <UButton
              variant="ghost"
              @click="renameOpen = false"
            >
              Cancel
            </UButton>
            <UButton
              type="submit"
              :disabled="!renameValue.trim()"
            >
              Save
            </UButton>
          </div>
        </form>
      </template>
    </UModal>

    <UModal v-model:open="leaveOpen">
      <template #content>
        <div class="p-6 space-y-4">
          <h2 class="text-lg font-semibold">
            Leave this view?
          </h2>
          <p class="text-sm text-(--ui-text-muted)">
            "{{ view?.name }}" disappears from your views. Only its owner can
            share it with you again.
          </p>
          <div class="flex gap-2 justify-end">
            <UButton
              variant="ghost"
              :disabled="leaving"
              @click="leaveOpen = false"
            >
              Cancel
            </UButton>
            <UButton
              color="error"
              :loading="leaving"
              @click="leaveView"
            >
              Leave
            </UButton>
          </div>
        </div>
      </template>
    </UModal>

    <UModal v-model:open="deleteOpen">
      <template #content>
        <div class="p-6 space-y-4">
          <h2 class="text-lg font-semibold">
            Delete this view?
          </h2>
          <p
            v-if="view?.ownCardCount"
            class="text-sm text-(--ui-text-muted)"
          >
            "{{ view.name }}", its tabs, its sharing settings and the
            {{ view.ownCardCount === 1 ? 'card' : `${view.ownCardCount} cards` }} created on it
            will be deleted. Cards added from elsewhere, or also on another view, are kept.
          </p>
          <p
            v-else
            class="text-sm text-(--ui-text-muted)"
          >
            "{{ view?.name }}", its tabs and its sharing settings will be
            removed. The records it shows are not touched.
          </p>
          <div class="flex gap-2 justify-end">
            <UButton
              variant="ghost"
              :disabled="deleting"
              @click="deleteOpen = false"
            >
              Cancel
            </UButton>
            <UButton
              color="error"
              :loading="deleting"
              @click="deleteView"
            >
              {{ view?.ownCardCount ? `Delete view and ${view.ownCardCount === 1 ? 'card' : `${view.ownCardCount} cards`}` : 'Delete' }}
            </UButton>
          </div>
        </div>
      </template>
    </UModal>
  </div>
</template>
