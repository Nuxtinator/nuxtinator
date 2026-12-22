// GET /api/views/:id/summary — what a pinned view's panel shows: the
// caller's count of its first tab's records per status, and the next open
// ones by due date. Stored views only.
import { withOrgPermission } from '#tenant/server'
import { holdRecordsSettings } from '#records/server'
import { requireView } from '../../../../utils/views'
import { requireRecordsReadScope } from '../../../../utils/view-records'
import { getViewSummary } from '../../../../utils/view-summary'
import { parseShelfViewId } from '../../../../utils/shelf'

export default defineEventHandler(async (event) => {
  const viewId = parseShelfViewId(getRouterParam(event, 'id'))
  return await withOrgPermission(event, { appId: 'views' }, 'views.use', async (tx, ctx) => {
    requireRecordsReadScope(ctx)
    holdRecordsSettings(tx)
    const { view } = await requireView(tx, ctx, viewId, 'view')
    return await getViewSummary(tx, ctx, view)
  })
})
