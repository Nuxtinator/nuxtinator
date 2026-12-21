import { REFRESH_COOKIE, clearSessionCookies, revokeSession, revokeSessionByRefreshToken } from '../../utils/sessions'
import { cookieName } from '../../utils/cookie-names'

// Ends this device's session. The session is found from the access token, or
// from the refresh token (cookie, or `refreshToken` in the body for native
// clients) when the access token has already expired.
export default defineEventHandler(async (event) => {
  const user = getAuthUser(event)
  const userAgent = getHeader(event, 'user-agent') || undefined

  const body = await readBody(event).catch(() => null) as { refreshToken?: unknown } | null
  const refreshToken = typeof body?.refreshToken === 'string' ? body.refreshToken : getCookie(event, cookieName(REFRESH_COOKIE))

  if (user?.sid) await revokeSession(user.sid)
  else if (refreshToken) await revokeSessionByRefreshToken(refreshToken)
  clearSessionCookies(event)

  // Log logout if user was authenticated
  if (user?.userId) {
    logLogout(user.userId, userAgent)
  }

  return { success: true }
})
