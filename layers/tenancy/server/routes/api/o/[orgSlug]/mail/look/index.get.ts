import { withOrgPermission } from '#tenant/server'
import { readMailLook } from '#core/server/utils/mail-look-api'

// How the org's system email looks: what it inherits from the host and what it chose.
export default defineEventHandler(async (event) => {
  const orgId = await withOrgPermission(event, 'org.mail.manage', async (_tx, ctx) => ctx.orgId)
  return await readMailLook(orgId)
})
