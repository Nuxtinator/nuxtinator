// PATCH /api/views/folders/:folderId — body { name }: renames a folder
// (views.pin). Returns the caller's shelf.
import { z } from 'zod'
import { withOrgPermission } from '#tenant/server'
import { parseFolderId, renameFolder, viewsFolderNameSchema } from '../../../../utils/folders'
import { getShelf } from '../../../../utils/shelf'

const Body = z.object({ name: viewsFolderNameSchema }).strict()

export default defineEventHandler(async (event) => {
  return await withOrgPermission(event, { appId: 'views' }, 'views.use', async (tx, ctx) => {
    const parsed = Body.safeParse(await readBody(event))
    if (!parsed.success) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid body', data: parsed.error.flatten() })
    }
    await renameFolder(tx, ctx, parseFolderId(getRouterParam(event, 'folderId')), parsed.data.name)
    return await getShelf(tx, ctx)
  })
})
