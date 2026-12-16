// PUT /api/views/order — body { folderId, items }: puts the folders and views
// at the top of the Everyone and Teams lists (folderId null), or one folder's
// views, in this order for everyone in the org (views.pin). Items left out
// keep their order after these. Returns the caller's shelf.
import { z } from 'zod'
import { withOrgPermission } from '#tenant/server'
import { arrangeList } from '../../../utils/folders'
import { getShelf } from '../../../utils/shelf'

const Body = z.object({
  folderId: z.string().uuid().nullable(),
  items: z.array(z.object({ kind: z.enum(['folder', 'view']), id: z.string().uuid() }).strict()).max(500)
}).strict()

export default defineEventHandler(async (event) => {
  return await withOrgPermission(event, { appId: 'views' }, 'views.use', async (tx, ctx) => {
    const parsed = Body.safeParse(await readBody(event))
    if (!parsed.success) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid body', data: parsed.error.flatten() })
    }
    await arrangeList(tx, ctx, parsed.data.folderId, parsed.data.items)
    return await getShelf(tx, ctx)
  })
})
