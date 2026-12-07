import { requireOperatorAdmin } from '#tenant/server'
import { sendMailLookTest } from '#core/server/utils/mail-look-api'

// Sends the sample email, in the saved look, to the admin asking.
export default defineEventHandler(async (event) => {
  const { userId } = await requireOperatorAdmin(event)
  return await sendMailLookTest(null, userId)
})
