// What a pinned view's panel on the landing page shows: how many of the
// records its first tab shows sit in each status, and the next open ones by
// due date. Counts and records are the caller's: the records kernel decides
// what each person sees, as it does on the view itself.

import type { Transaction } from 'kysely'
import type { Database } from '#core/server/database/schema'
import type { TenantContext } from '#tenant/server'
import {
  closingRulesOf,
  getRecordType,
  getRecordTypeFields,
  listRecords,
  requireRecordType,
  requireTypePermission
} from '#records/server'
import type { ViewsLayout } from '../database/schema'
import { listTabs, type ViewDefinition, type ViewRow } from './views'
import { mergedListOpts, viewItemIds } from './view-records'

type Tx = Transaction<Database>

/** How many open records a panel lists. */
export const VIEWS_SUMMARY_UPCOMING = 3

export interface ViewsSummary {
  layout: ViewsLayout
  total: number
  /** Records per status, in the status field's option order; statuses with none are left out. */
  statuses: Array<{ key: string, label: string, color: string | null, closed: boolean, count: number }>
  /** Open records, soonest due first; records with no due date follow. */
  upcoming: Array<{ id: string, name: string, status: string | null, due: string | null, assignedTo: string[] }>
}

export async function getViewSummary(tx: Tx, ctx: TenantContext, view: ViewRow): Promise<ViewsSummary> {
  await requireTypePermission(tx, ctx, view.record_type_key, 'read')
  await requireRecordType(tx, view.record_type_key, ctx)
  const [tab] = await listTabs(tx, view.id)
  if (!tab) return { layout: 'table', total: 0, statuses: [], upcoming: [] }

  const { sort: _sort, dir: _dir, ...opts } = mergedListOpts(view, tab, {})
  const base = { ...opts, ids: (view.definition as ViewDefinition).picked ? await viewItemIds(tx, view.id) : undefined }
  const count = async (filters?: Record<string, unknown>) =>
    (await listRecords(tx, ctx, view.record_type_key, { ...base, filters, limit: 1 })).total

  const type = await getRecordType(tx, view.record_type_key)
  const defs = await getRecordTypeFields(tx, view.record_type_key)
  const rules = type ? closingRulesOf(type, defs) : { statusKey: null, closedStatuses: [] as string[] }
  const statusDef = rules.statusKey ? defs.find(d => d.key === rules.statusKey) : undefined
  const dueKey = type?.dueField && defs.some(d => d.key === type.dueField && !d.orphan) ? type.dueField : undefined

  const total = await count()
  const statuses: ViewsSummary['statuses'] = []
  if (statusDef && total > 0) {
    for (const [key, option] of Object.entries(statusDef.options ?? {})) {
      if (option.deleted) continue
      const n = await count({ [statusDef.key]: key })
      if (n > 0) statuses.push({ key, label: option.label, color: option.color ?? null, closed: !!option.closed, count: n })
    }
  }

  const open = await listRecords(tx, ctx, view.record_type_key, {
    ...base,
    excludeStatuses: rules.closedStatuses,
    sort: dueKey ?? 'updated_at',
    dir: dueKey ? 'asc' : 'desc',
    limit: VIEWS_SUMMARY_UPCOMING
  })
  const upcoming = open.items.map((r) => {
    const due = dueKey ? (r.data as Record<string, unknown>)[dueKey] : null
    return { id: r.id, name: r.name, status: r.status, due: typeof due === 'string' ? due : null, assignedTo: r.assignedTo }
  })

  return { layout: tab.layout, total, statuses, upcoming }
}
