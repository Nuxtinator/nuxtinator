import { requireOperatorAdmin } from '#tenant/server'
import { previewMailLook } from '#core/server/utils/mail-look-api'

// Body: the unsaved { name, color, footer }. Returns { html } of a sample email.
export default defineEventHandler(async (event) => {
  await requireOperatorAdmin(event)
  return await previewMailLook(event, null)
})
