import { requireOperatorAdmin } from '#tenant/server'
import { readMailLook } from '#core/server/utils/mail-look-api'

// How the host's system email looks: what it inherits from code and what was chosen here.
export default defineEventHandler(async (event) => {
  await requireOperatorAdmin(event)
  return await readMailLook(null)
})
