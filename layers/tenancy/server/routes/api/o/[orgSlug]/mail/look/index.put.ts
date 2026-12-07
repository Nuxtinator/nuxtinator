import { withOrgPermission } from '#tenant/server'
import { logUpdate } from '#core/server/utils/activity-logger'
import { saveMailLook } from '#core/server/utils/mail-look-api'

// Body: { name, color, footer }; an empty field goes back to the host's.
export default defineEventHandler(async (event) => {
  const { orgId, userId } = await withOrgPermission(event, 'org.mail.manage', async (_tx, ctx) => ({ orgId: ctx.orgId, userId: ctx.userId }))
  const res = await saveMailLook(event, orgId)
  logUpdate('core_settings', `${orgId}:core:email_look`, userId, res.overrides)
  return res
})
