// GET /api/records/schema/field-kinds
// The field kinds an admin can add on this host: the built-in ones whose
// storage is available, plus the admin-creatable kinds other layers register
// with their server part loaded. Returns { kinds: string[] }.
// Permission: records.schema.manage.

import { withOrgPermission } from '#tenant/server'
import { availableAdminFieldKinds } from '#records/server'

export default defineEventHandler(async (event) => {
  return await withOrgPermission(event, { appId: 'records' }, 'records.schema.manage', async () => {
    return { kinds: availableAdminFieldKinds() }
  })
})
