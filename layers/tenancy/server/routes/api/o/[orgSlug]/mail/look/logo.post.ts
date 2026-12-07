import { withOrgPermission } from '#tenant/server'
import { logUpdate } from '#core/server/utils/activity-logger'
import { uploadMailLogo } from '#core/server/utils/mail-look-api'

// Multipart `file`: a PNG, JPEG or GIF for the banner.
export default defineEventHandler(async (event) => {
  const { orgId, userId } = await withOrgPermission(event, 'org.mail.manage', async (_tx, ctx) => ({ orgId: ctx.orgId, userId: ctx.userId }))
  const res = await uploadMailLogo(event, orgId)
  logUpdate('core_settings', `${orgId}:core:email_look`, userId, { logoUrl: res.overrides.logoUrl })
  return res
})
