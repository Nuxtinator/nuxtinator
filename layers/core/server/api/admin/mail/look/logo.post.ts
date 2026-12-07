import { requireOperatorAdmin } from '#tenant/server'
import { logUpdate } from '#core/server/utils/activity-logger'
import { uploadMailLogo } from '#core/server/utils/mail-look-api'

// Multipart `file`: a PNG, JPEG or GIF for the banner.
export default defineEventHandler(async (event) => {
  const { userId } = await requireOperatorAdmin(event)
  const res = await uploadMailLogo(event, null)
  logUpdate('core_host_settings', 'core:email_look', userId, { logoUrl: res.overrides.logoUrl })
  return res
})
