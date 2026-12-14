// PUT /api/views/pins/:viewId — pins a view open to Everyone for the whole org,
// after the others (views.pin). Returns the caller's shelf.
import { withOrgPermission } from '#tenant/server'
import { getShelf, parseShelfViewId, pinView } from '../../../../utils/shelf'

export default defineEventHandler(async (event) => {
  return await withOrgPermission(event, { appId: 'views' }, 'views.use', async (tx, ctx) => {
    await pinView(tx, ctx, parseShelfViewId(getRouterParam(event, 'viewId')))
    return await getShelf(tx, ctx)
  })
})
