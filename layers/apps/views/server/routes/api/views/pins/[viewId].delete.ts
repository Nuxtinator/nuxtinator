// DELETE /api/views/pins/:viewId — unpins a view for the org (views.pin).
// Returns the caller's shelf.
import { withOrgPermission } from '#tenant/server'
import { getShelf, parseShelfViewId, unpinView } from '../../../../utils/shelf'

export default defineEventHandler(async (event) => {
  return await withOrgPermission(event, { appId: 'views' }, 'views.use', async (tx, ctx) => {
    await unpinView(tx, ctx, parseShelfViewId(getRouterParam(event, 'viewId')))
    return await getShelf(tx, ctx)
  })
})
