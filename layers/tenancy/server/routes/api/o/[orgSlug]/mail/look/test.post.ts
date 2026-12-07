import { withOrgPermission } from '#tenant/server'
import { sendMailLookTest } from '#core/server/utils/mail-look-api'

// Sends the sample email, in the org's saved look and from its domain, to the person asking.
export default defineEventHandler(async (event) => {
  const { orgId, userId } = await withOrgPermission(event, 'org.mail.manage', async (_tx, ctx) => ({ orgId: ctx.orgId, userId: ctx.userId }))
  return await sendMailLookTest(orgId, userId)
})
