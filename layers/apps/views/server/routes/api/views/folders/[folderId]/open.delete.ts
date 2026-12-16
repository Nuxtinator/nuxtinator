// DELETE /api/views/folders/:folderId/open — collapses the folder for the
// caller. Returns the caller's shelf.
import { withOrgPermission } from '#tenant/server'
import { parseFolderId, setFolderOpen } from '../../../../../utils/folders'
import { getShelf } from '../../../../../utils/shelf'

export default defineEventHandler(async (event) => {
  return await withOrgPermission(event, { appId: 'views' }, 'views.use', async (tx, ctx) => {
    await setFolderOpen(tx, ctx, parseFolderId(getRouterParam(event, 'folderId')), false)
    return await getShelf(tx, ctx)
  })
})
