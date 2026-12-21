import bcrypt from 'bcrypt'
import { db } from '../../utils/database'
import { enforceReauthRateLimit, logReauthFailed } from '../../utils/password-sign-in'
import { markReauthenticated } from '../../utils/sessions'

// Step-up with the account password: marks this session as recently
// authenticated so sensitive endpoints accept it for the next few minutes.
// Provider-only accounts step up by signing in with their provider instead.
export default defineEventHandler(async (event) => {
  const user = requireAuth(event)
  const userAgent = getHeader(event, 'user-agent') || undefined
  const body = await readBody(event).catch(() => null) as { password?: unknown } | null
  const password = typeof body?.password === 'string' ? body.password : ''

  if (!password) {
    throw createError({ statusCode: 400, statusMessage: 'Password is required' })
  }

  await enforceReauthRateLimit(event, user.userId, '/api/auth/reauth')

  const row = await db.selectFrom('users').select('password').where('id', '=', user.userId).executeTakeFirst()
  const ok = row?.password ? await bcrypt.compare(password, row.password) : false
  if (!ok) {
    await logReauthFailed(user.userId, userAgent)
    throw createError({ statusCode: 401, statusMessage: 'Password is incorrect' })
  }

  await markReauthenticated(user.sid, event)
  logEvent({ eventType: 'REAUTH', tableName: 'sessions', recordId: user.sid, userId: user.userId, userAgent })
  return { success: true }
})
