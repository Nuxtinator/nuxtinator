import { getAccountPath, withQueryParams } from '../../../utils/account-path'
import { getReauthMethod } from '../../../utils/reauth-method-registry'

// Starts a registered step-up method for the signed-in user. Body:
// `redirect`, the page to come back to.
export default defineEventHandler(async (event) => {
  const user = requireAuth(event)
  const method = getReauthMethod(getRouterParam(event, 'method') || '')
  if (!method || !(await method.available(user.userId))) {
    throw createError({ statusCode: 404, statusMessage: 'That way to confirm it\'s you isn\'t available' })
  }
  const body = await readBody(event).catch(() => null) as { redirect?: unknown } | null
  const raw = typeof body?.redirect === 'string' && body.redirect.startsWith('/') ? body.redirect : getAccountPath(event)
  return await method.start(event, { userId: user.userId, redirect: withQueryParams(raw, {}) })
})
