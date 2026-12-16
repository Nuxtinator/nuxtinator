// PUT /api/views/folders — body { folderIds }: puts the org's folders in this
// order (views.pin). Returns the caller's shelf.
import { z } from 'zod'
import { withOrgPermission } from '#tenant/server'
import { reorderFolders } from '../../../../utils/folders'
import { getShelf } from '../../../../utils/shelf'

const Body = z.object({ folderIds: z.array(z.string().uuid()).max(100) }).strict()

export default defineEventHandler(async (event) => {
  return await withOrgPermission(event, { appId: 'views' }, 'views.use', async (tx, ctx) => {
    const parsed = Body.safeParse(await readBody(event))
    if (!parsed.success) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid body', data: parsed.error.flatten() })
    }
    await reorderFolders(tx, ctx, parsed.data.folderIds)
    return await getShelf(tx, ctx)
  })
})
