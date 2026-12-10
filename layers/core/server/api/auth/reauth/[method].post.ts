import { getAccountPath, withQueryParams } from '../../../utils/account-path'
import { enforceReauthRateLimit } from '../../../utils/password-sign-in'
import { getReauthMethod, isReauthMethodAvailable } from '../../../utils/reauth-method-registry'

// Starts a registered step-up method for the signed-in user. Body:
// `redirect`, the page to come back to.
export default defineEventHandler(async (event) => {
  const user = requireAuth(event)
  const id = getRouterParam(event, 'method') || ''
  const method = getReauthMethod(id)
  if (!method || !(await isReauthMethodAvailable(method, user.userId))) {
    throw createError({ statusCode: 404, statusMessage: 'That way to confirm it\'s you isn\'t available' })
  }
  await enforceReauthRateLimit(event, user.userId, `/api/auth/reauth/${id}`)
  const body = await readBody(event).catch(() => null) as { redirect?: unknown } | null
  const raw = typeof body?.redirect === 'string' && body.redirect.startsWith('/') ? body.redirect : getAccountPath(event)
  await logEvent({ eventType: 'REAUTH_METHOD_STARTED', tableName: 'sessions', recordId: user.sid, userId: user.userId, userAgent: getHeader(event, 'user-agent') || undefined, metadata: { method: id } })
  return await method.start(event, { userId: user.userId, redirect: withQueryParams(raw, {}) })
})
