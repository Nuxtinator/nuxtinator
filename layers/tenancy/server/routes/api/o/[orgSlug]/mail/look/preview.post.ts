import { withOrgPermission } from '#tenant/server'
import { previewMailLook } from '#core/server/utils/mail-look-api'

// Body: the unsaved { name, color, footer }. Returns { html } of a sample email.
export default defineEventHandler(async (event) => {
  const orgId = await withOrgPermission(event, 'org.mail.manage', async (_tx, ctx) => ctx.orgId)
  return await previewMailLook(event, orgId)
})
