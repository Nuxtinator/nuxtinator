import bcrypt from 'bcrypt'
import { db } from '../../utils/database'
import { sendTemplateEmail } from '#email'
import { consumeRateLimit, logRateLimitExceeded } from '../../utils/rate-limit'
import { getClientIp } from '../../utils/client-ip'
import { readBody, getHeader, setResponseHeader } from 'h3'
import { getSiteUrl } from '../../utils/site-url'
import { createUserAccount, DISPLAY_NAME_MAX_LENGTH, hasControlCharacters, type CreatedAccount } from '../../utils/accounts'
import { isPlainEmailAddress, normalizeEmail } from '../../utils/email-address'
import { isSelfRegistrationOpen } from '../../utils/registration'
import { startSession, nativeTokenFields } from '../../utils/sessions'
import { useRuntimeConfig, createError } from '#imports'
import { launcherPath } from '#core/app/utils/launcher'
import { sameSitePath } from '#core/app/utils/sign-in-redirect'
import { withQueryParams } from '../../utils/account-path'

// What every registration that isn't the first user's gets back, whether or
// not the address already had an account.
const CHECK_YOUR_EMAIL = {
  success: true,
  autoLoggedIn: false,
  requiresVerification: true,
  message: 'Registration successful! Please check your email to verify your account.'
}

// Tells an address that already has an account that someone tried to register
// it. At most 3 a day per address, so it can't be used to flood a mailbox.
async function sendAccountExistsNote(email: string): Promise<void> {
  const rateCheck = await consumeRateLimit('REGISTER_EXISTS_NOTE', 'email', email, 24 * 60 * 60 * 1000, 3)
  if (!rateCheck.allowed) return

  try {
    const siteUrl = getSiteUrl()
    const emailSent = await sendTemplateEmail({
      to: email,
      template: 'accountExists',
      data: { loginUrl: `${siteUrl}/login`, resetUrl: `${siteUrl}/login?view=reset` }
    })

    if (!emailSent) {
      console.error('Failed to send account-exists email to:', email)
    }
  } catch (err) {
    console.error('Error sending account-exists email:', err)
  }
}

export default defineEventHandler(async (event) => {
  const body = await readBody(event)
  const password = body?.password
  const display_name = typeof body?.display_name === 'string' ? body.display_name.trim() : ''
  const email = normalizeEmail(body?.email)
  const redirect = sameSitePath(body?.redirect)

  if (!email || !password || typeof password !== 'string' || !display_name) {
    throw createError({ statusCode: 400, statusMessage: 'Email, password, and display name are required' })
  }

  if (!isPlainEmailAddress(email)) {
    throw createError({ statusCode: 400, statusMessage: 'Please enter a valid email address' })
  }

  if (display_name.length < 2) {
    throw createError({ statusCode: 400, statusMessage: 'Display name must be at least 2 characters long' })
  }

  if (display_name.length > DISPLAY_NAME_MAX_LENGTH) {
    throw createError({ statusCode: 400, statusMessage: `Display name is too long (max ${DISPLAY_NAME_MAX_LENGTH} characters)` })
  }

  if (hasControlCharacters(display_name)) {
    throw createError({ statusCode: 400, statusMessage: 'Display name contains characters that are not allowed' })
  }

  if (!(await isSelfRegistrationOpen(db))) {
    throw createError({ statusCode: 403, statusMessage: 'Registration is closed', data: { code: 'registration_closed' } })
  }

  // Rate limit by client IP; counting and recording the attempt is one atomic step.
  const clientIp = getClientIp(event)
  const userAgent = getHeader(event, 'user-agent') || undefined
  const rateCheck = await consumeRateLimit('REGISTER_ATTEMPT', 'ip', clientIp, 15 * 60 * 1000, 10)

  if (!rateCheck.allowed) {
    logRateLimitExceeded(clientIp, '/api/auth/register', userAgent)
    setResponseHeader(event, 'Retry-After', rateCheck.retryAfterSeconds!)
    throw createError({
      statusCode: 429,
      statusMessage: 'Too many registration attempts. Please try again later.'
    })
  }

  // Hash password
  const hashedPassword = await bcrypt.hash(password, 12)

  // First-user check + insert run atomically inside a transaction (see
  // createUserAccount). The activity-log insert also rides on this
  // transaction so the "who got the admin role" audit row commits with the
  // user row.
  let account: CreatedAccount
  try {
    account = await db.transaction().execute(trx =>
      createUserAccount(trx, { email, display_name, passwordHash: hashedPassword, verified: false, selfSignup: true }, userAgent)
    )
  } catch (err) {
    // The address already has an account: nothing is created, and the caller
    // can't tell. The account's owner hears about it by email instead.
    if ((err as { statusCode?: number } | null)?.statusCode !== 409) throw err
    await sendAccountExistsNote(email)
    return CHECK_YOUR_EMAIL
  }
  const { userId, tokenKey, isFirstUser } = account

  // First user gets auto-logged-in — no verification email, session started directly.
  if (isFirstUser) {
    const tokens = await startSession(event, { id: userId, email, display_name })

    return {
      success: true,
      autoLoggedIn: true,
      requiresVerification: false,
      // Multi-tenant: first user has no orgs yet — land them on the picker,
      // where they create the first org via the host-admin endpoint. Single-
      // tenant: no orgs exist, so land on the launcher.
      redirect: redirect ?? (useRuntimeConfig(event).public.tenancy === true ? '/orgs' : launcherPath()),
      ...nativeTokenFields(event, tokens),
      user: {
        id: userId,
        email,
        display_name,
        avatar: '',
        verified: true,
        is_admin: true,
        permissions: []
      }
    }
  }

  // Normal registration: send verification email. Any failure is logged and
  // swallowed — the account is already committed, so turning an email failure
  // into a 500 would trap the user with an account they can't re-register.
  const verificationUrl = getSiteUrl() + withQueryParams('/api/auth/verify', { token: tokenKey, ...(redirect && { redirect }) })

  try {
    const emailSent = await sendTemplateEmail({
      to: email,
      template: 'verification',
      data: {
        userName: display_name,
        verificationUrl
      }
    })

    if (!emailSent) {
      console.error('Failed to send verification email to:', email)
    }
  } catch (err) {
    console.error('Error sending verification email:', err)
  }

  return CHECK_YOUR_EMAIL
})
