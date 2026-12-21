import { NO_PENDING_EMAIL_CHANGE } from '../../../utils/accounts'
import { db } from '../../../utils/database'
import { renewRefreshToken, revokeUserSessions } from '../../../utils/sessions'

// Signs out every device except this one.
export default defineEventHandler(async (event) => {
  const user = requireAuth(event)
  await revokeUserSessions(user.userId, user.sid)
  // A copy of this device's refresh token is one of the others.
  await renewRefreshToken(event, user.sid)

  // One of those devices may have asked for an email change; its link stops working.
  await db.updateTable('users').set(NO_PENDING_EMAIL_CHANGE).where('id', '=', user.userId).execute()

  // Layers that issued their own credentials for the user revoke them.
  try {
    await useNitroApp().hooks.callHook('user.sessions.revoked', { userId: user.userId })
  } catch (err) {
    console.warn('[hook user.sessions.revoked] handler threw:', err)
  }

  logEvent({
    eventType: 'SESSIONS_REVOKED_OTHERS',
    tableName: 'sessions',
    userId: user.userId,
    userAgent: getHeader(event, 'user-agent') || undefined
  })
  return { success: true }
})
