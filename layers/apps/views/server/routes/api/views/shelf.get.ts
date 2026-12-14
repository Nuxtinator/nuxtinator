// GET /api/views/shelf — the views pinned for the org (in their order) and the
// ones the caller starred, as ids, plus whether the caller may pin.
import { withOrgPermission } from '#tenant/server'
import { getShelf } from '../../../utils/shelf'

export default defineEventHandler(async (event) => {
  return await withOrgPermission(event, { appId: 'views' }, 'views.use', async (tx, ctx) => {
    return await getShelf(tx, ctx)
  })
})
