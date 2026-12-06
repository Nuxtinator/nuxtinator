import bcrypt from 'bcrypt'
import crypto from 'crypto'
import { sql } from 'kysely'
import { sendTemplateEmail } from '#email'

// How long the emailed link can confirm the change.
const EMAIL_CHANGE_TTL_MS = 60 * 60 * 1000

export default defineEventHandler(async (event) => {
  // Require authentication
  const user = requireAuth(event)

  // Get request body
  const body = await readBody(event)
  const { new_email, current_password } = body

  // Validate input
  if (!new_email || typeof new_email !== 'string') {
    throw createError({
      statusCode: 400,
      statusMessage: 'New email is required'
    })
  }

  if (current_password !== undefined && typeof current_password !== 'string') {
    throw createError({
      statusCode: 400,
      statusMessage: 'Current password must be a string'
    })
  }

  const trimmedEmail = new_email.trim().toLowerCase()

  // Validate email format
  if (!isPlainEmailAddress(trimmedEmail)) {
    throw createError({
      statusCode: 400,
      statusMessage: 'Invalid email format'
    })
  }

  // Get current user data including password
  const currentUser = await db
    .selectFrom('users')
    .select(['email', 'password'])
    .where('id', '=', user.userId)
    .executeTakeFirst()

  if (!currentUser) {
    throw createError({
      statusCode: 404,
      statusMessage: 'User not found'
    })
  }

  // Check if new email is same as current
  if (trimmedEmail === currentUser.email) {
    throw createError({
      statusCode: 400,
      statusMessage: 'New email must be different from current email'
    })
  }

  // Confirmed by the current password, or by a recent re-authentication for
  // accounts without one.
  if (current_password) {
    await enforceReauthRateLimit(event, user.userId, '/api/profile/email')

    // Verify current password
    const isPasswordValid = currentUser.password
      ? await bcrypt.compare(current_password, currentUser.password)
      : false

    if (!isPasswordValid) {
      await logReauthFailed(user.userId, getHeader(event, 'user-agent') || undefined)

      // Log failed attempt
      logEvent({
        eventType: 'EMAIL_CHANGE_FAILED',
        tableName: 'users',
        recordId: user.userId,
        userId: user.userId,
        userAgent: getHeader(event, 'user-agent') || undefined,
        metadata: {
          reason: 'invalid_password',
          attempted_new_email: trimmedEmail
        }
      })

      throw createError({
        statusCode: 401,
        statusMessage: 'Current password is incorrect'
      })
    }
  } else {
    await requireRecentAuth(event)
  }

  const rateCheck = await consumeRateLimit('EMAIL_CHANGE_REQUEST', 'user', user.userId, 60 * 60 * 1000, 5)
  if (!rateCheck.allowed) {
    logRateLimitExceeded(user.userId, '/api/profile/email', getHeader(event, 'user-agent') || undefined)
    setResponseHeader(event, 'Retry-After', rateCheck.retryAfterSeconds!)
    throw createError({
      statusCode: 429,
      statusMessage: 'Too many email change requests. Try again later.'
    })
  }

  // The answer never shows whether the new address already has an account.
  const requested = {
    success: true,
    message: 'Verification email sent to new address'
  }

  // Check if new email is already taken by another user
  const existingUser = await db
    .selectFrom('users')
    .select('id')
    .where(sql`lower(email)`, '=', trimmedEmail)
    .executeTakeFirst()

  if (existingUser) {
    return requested
  }

  // Generate verification token
  const emailChangeToken = crypto.randomUUID()

  // Store pending email and token
  await db
    .updateTable('users')
    .set({
      pending_email: trimmedEmail,
      email_change_token: emailChangeToken,
      email_change_expires_at: new Date(Date.now() + EMAIL_CHANGE_TTL_MS),
      updated: sql`now()`
    })
    .where('id', '=', user.userId)
    .execute()

  // Get runtime config for email
  const config = useRuntimeConfig()

  // Send verification email to NEW email address
  try {
    const verificationUrl = `${getSiteUrl()}/api/auth/verify-email-change?token=${emailChangeToken}`

    const emailSent = await sendTemplateEmail({
      to: trimmedEmail,
      subject: 'Verify Your New Email Address',
      template: 'emailChangeVerification',
      data: {
        userName: user.display_name,
        oldEmail: currentUser.email,
        newEmail: trimmedEmail,
        verificationUrl: verificationUrl
      }
    })

    if (!emailSent) {
      throw new Error('verification email was not sent')
    }

    // Log successful email change request
    logEvent({
      eventType: 'EMAIL_CHANGE_REQUESTED',
      tableName: 'users',
      recordId: user.userId,
      userId: user.userId,
      userAgent: getHeader(event, 'user-agent') || undefined,
      metadata: {
        old_email: currentUser.email,
        new_email: trimmedEmail
      }
    })

    return requested
  } catch (error) {
    console.error('Error sending verification email:', error)

    // Clean up pending email change on error
    await db
      .updateTable('users')
      .set(NO_PENDING_EMAIL_CHANGE)
      .where('id', '=', user.userId)
      .execute()

    // Only an address with no account reaches the send, so this answer can
    // single one out only while mail is failing, for a signed-in, rate-limited caller.
    throw createError({
      statusCode: 500,
      statusMessage: 'Failed to send verification email. Try again later.'
    })
  }
})
