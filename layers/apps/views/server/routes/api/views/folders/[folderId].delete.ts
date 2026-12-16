// DELETE /api/views/folders/:folderId — deletes a folder; its views go back
// to the main list (views.pin). Returns the caller's shelf.
import { withOrgPermission } from '#tenant/server'
import { deleteFolder, parseFolderId } from '../../../../utils/folders'
import { getShelf } from '../../../../utils/shelf'

export default defineEventHandler(async (event) => {
  return await withOrgPermission(event, { appId: 'views' }, 'views.use', async (tx, ctx) => {
    await deleteFolder(tx, ctx, parseFolderId(getRouterParam(event, 'folderId')))
    return await getShelf(tx, ctx)
  })
})
