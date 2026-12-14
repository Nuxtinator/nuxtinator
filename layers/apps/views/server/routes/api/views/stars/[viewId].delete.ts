// DELETE /api/views/stars/:viewId — takes the star off a view. Returns the
// caller's shelf.
import { withOrgPermission } from '#tenant/server'
import { getShelf, parseShelfViewId, unstarView } from '../../../../utils/shelf'

export default defineEventHandler(async (event) => {
  return await withOrgPermission(event, { appId: 'views' }, 'views.use', async (tx, ctx) => {
    await unstarView(tx, ctx, parseShelfViewId(getRouterParam(event, 'viewId')))
    return await getShelf(tx, ctx)
  })
})
