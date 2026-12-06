import { db, sql } from '../../utils/database'
import { normalizeEmail } from '../../utils/email-address'
import { logLoginFailed, logLogin } from '../../utils/activity-logger'
import { comparePassword, enforceLoginRateLimit, releaseLoginAttempt } from '../../utils/password-sign-in'
import { startSession, nativeTokenFields } from '../../utils/sessions'
import { completeVerification, postSignInRedirect } from '../../utils/accounts'
import { readBody, getHeader } from 'h3'
import { createError } from '#imports'

export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const email = normalizeEmail(body?.email)
  const password = body?.password

  if (!email || !password || typeof password !== 'string') {
    throw createError({ statusCode: 400, statusMessage: 'Email and password are required' })
  }

  const userAgent = getHeader(event, 'user-agent') || undefined
  const attempt = await enforceLoginRateLimit(event, email, '/api/auth/login')

  // Query existing user from database
  const user = await db
    .selectFrom('users')
    .selectAll()
    .where(sql`lower(email)`, '=', email)
    .executeTakeFirst()

  // Verify password. An unknown email or a provider-only account (no password)
  // gets a wrong password's answer after the same work, so neither is leaked.
  const isValidPassword = await comparePassword(password, user?.password)
  if (!user || !isValidPassword) {
    const reason = !user ? 'user_not_found' : user.password === null ? 'no_password' : 'invalid_password'
    logLoginFailed(email, userAgent, { reason })
    throw createError({ statusCode: 401, statusMessage: 'Invalid credentials' })
  }

  // The password was right, so this attempt isn't a guess.
  await releaseLoginAttempt(attempt)

  // Check if user is verified. The right password from the browser that
  // opened the account's verification link is what verifies it.
  if (!user.verified && !(await completeVerification(event, user))) {
    logLoginFailed(email, userAgent, { reason: 'not_verified' })
    throw createError({
      statusCode: 401,
      statusMessage: 'Please verify your email address before logging in. Open the link in the email we sent you, then sign in on the page it opens.'
    })
  }

  const tokens = await startSession(event, user)

  // Log successful login
  logLogin(user.id, userAgent)

  // Login flow respects ?redirect=… on the client side; this is the default.
  const redirect = await postSignInRedirect(event, user.id)

  return {
    success: true,
    redirect,
    ...nativeTokenFields(event, tokens),
    user: {
      id: user.id,
      email: user.email,
      display_name: user.display_name,
      avatar: user.avatar,
      verified: true,
      is_admin: user.is_admin ?? false,
      // Permissions are now per-org. The login response intentionally omits
      // them; clients fetch them from `/api/o/:slug` on org enter.
      permissions: []
    }
  }
})
