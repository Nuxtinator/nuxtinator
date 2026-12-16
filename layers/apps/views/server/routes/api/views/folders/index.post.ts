// POST /api/views/folders — body { name }: adds a folder for the whole org,
// after the others (views.pin). Returns the caller's shelf and the new
// folder's id as `folderId`.
import { z } from 'zod'
import { withOrgPermission } from '#tenant/server'
import { createFolder, viewsFolderNameSchema } from '../../../../utils/folders'
import { getShelf } from '../../../../utils/shelf'

const Body = z.object({ name: viewsFolderNameSchema }).strict()

export default defineEventHandler(async (event) => {
  return await withOrgPermission(event, { appId: 'views' }, 'views.use', async (tx, ctx) => {
    const parsed = Body.safeParse(await readBody(event))
    if (!parsed.success) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid body', data: parsed.error.flatten() })
    }
    const folderId = await createFolder(tx, ctx, parsed.data.name)
    return { ...await getShelf(tx, ctx), folderId }
  })
})
