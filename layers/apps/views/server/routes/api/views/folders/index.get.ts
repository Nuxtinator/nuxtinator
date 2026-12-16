// GET /api/views/folders — the folders the caller sees, in their order, with
// whether the caller expanded each.
import { withOrgPermission } from '#tenant/server'
import { listFolders } from '../../../../utils/folders'

export default defineEventHandler(async (event) => {
  return await withOrgPermission(event, { appId: 'views' }, 'views.use', async (tx, ctx) => {
    return { folders: await listFolders(tx, ctx) }
  })
})
