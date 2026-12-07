import { withOrgPermission } from '#tenant/server'
import { logUpdate } from '#core/server/utils/activity-logger'
import { removeMailLogo } from '#core/server/utils/mail-look-api'

export default defineEventHandler(async (event) => {
  const { orgId, userId } = await withOrgPermission(event, 'org.mail.manage', async (_tx, ctx) => ({ orgId: ctx.orgId, userId: ctx.userId }))
  const res = await removeMailLogo(orgId)
  logUpdate('core_settings', `${orgId}:core:email_look`, userId, { logoUrl: null })
  return res
})
