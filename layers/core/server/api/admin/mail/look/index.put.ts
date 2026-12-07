import { requireOperatorAdmin } from '#tenant/server'
import { logUpdate } from '#core/server/utils/activity-logger'
import { saveMailLook } from '#core/server/utils/mail-look-api'

// Body: { name, color, footer }; an empty field goes back to the default.
export default defineEventHandler(async (event) => {
  const { userId } = await requireOperatorAdmin(event)
  const res = await saveMailLook(event, null)
  logUpdate('core_host_settings', 'core:email_look', userId, res.overrides)
  return res
})
