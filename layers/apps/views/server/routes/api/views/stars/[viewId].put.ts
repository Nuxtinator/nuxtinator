// PUT /api/views/stars/:viewId — stars a view the caller can open, for the
// caller alone. Returns the caller's shelf.
import { withOrgPermission } from '#tenant/server'
import { getShelf, parseShelfViewId, starView } from '../../../../utils/shelf'

export default defineEventHandler(async (event) => {
  return await withOrgPermission(event, { appId: 'views' }, 'views.use', async (tx, ctx) => {
    await starView(tx, ctx, parseShelfViewId(getRouterParam(event, 'viewId')))
    return await getShelf(tx, ctx)
  })
})
