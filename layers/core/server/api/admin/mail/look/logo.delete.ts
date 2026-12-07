import { requireOperatorAdmin } from '#tenant/server'
import { logUpdate } from '#core/server/utils/activity-logger'
import { removeMailLogo } from '#core/server/utils/mail-look-api'

export default defineEventHandler(async (event) => {
  const { userId } = await requireOperatorAdmin(event)
  const res = await removeMailLogo(null)
  logUpdate('core_host_settings', 'core:email_look', userId, { logoUrl: null })
  return res
})
