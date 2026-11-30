// Test-only trigger for the draft image sweep, so a test can run it on
// demand. A 404 anywhere else.
import { sweepImageDrafts } from '../../../utils/text-images'

export default defineEventHandler(async () => {
  if (!process.env.VITEST) {
    throw createError({ statusCode: 404, statusMessage: 'Not found' })
  }
  await sweepImageDrafts()
  return { ok: true }
})
