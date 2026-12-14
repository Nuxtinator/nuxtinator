// PUT /api/views/pins — body { viewIds }: puts the org's pinned views in this
// order (views.pin). Returns the caller's shelf.
import { z } from 'zod'
import { withOrgPermission } from '#tenant/server'
import { getShelf, reorderPins } from '../../../../utils/shelf'

const Body = z.object({ viewIds: z.array(z.string().uuid()).max(100) }).strict()

export default defineEventHandler(async (event) => {
  return await withOrgPermission(event, { appId: 'views' }, 'views.use', async (tx, ctx) => {
    const parsed = Body.safeParse(await readBody(event))
    if (!parsed.success) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid body', data: parsed.error.flatten() })
    }
    await reorderPins(tx, ctx, parsed.data.viewIds)
    return await getShelf(tx, ctx)
  })
})
