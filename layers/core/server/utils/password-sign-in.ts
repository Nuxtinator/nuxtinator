import bcrypt from 'bcrypt'
import { randomUUID } from 'node:crypto'
import type { H3Event } from 'h3'
import { db, sql } from './database'
import { getClientIp } from './client-ip'
import { logEvent, logLoginFailed } from './activity-logger'
import { checkRateLimit, consumeRateLimit, logRateLimitExceeded } from './rate-limit'

// Anything that accepts an account's password for an email (password login,
// linking a sign-in provider to a password account) shares one set of limits
// and one failure log, so a second entry point can't add guesses.

const WINDOW_MS = 15 * 60 * 1000

// Failed sign-ins per window: one address at one email (tight, so a guesser
// locks out their own address, not the owner), one address, and one email.
// The email cap bounds guesses spread over many addresses; a guesser needs
// two addresses to reach it and lock the owner out for the window.
const PAIR_LIMIT = 10
const IP_LIMIT = 30
const EMAIL_LIMIT = 20

// A sign-in attempt's place in each count, taken before the password check
// and given back on success, so only failures use up the budget.
export interface LoginAttempt {
  keys: Array<{ field: string, value: string }>
}

// Counting and recording an attempt is one atomic step per limit, so a burst
// of concurrent requests can't all pass. Throws 429 when a limit is reached.
export async function enforceLoginRateLimit(event: H3Event, email: string, endpoint: string): Promise<LoginAttempt> {
  const ip = getClientIp(event)
  const limits = [
    { field: 'email_ip', value: `${email} ${ip}`, max: PAIR_LIMIT },
    // Clients whose address is unknown must not all share one budget.
    ...(ip === 'unknown' ? [] : [{ field: 'ip', value: ip, max: IP_LIMIT }]),
    { field: 'email', value: email, max: EMAIL_LIMIT }
  ]

  const attempt: LoginAttempt = { keys: [] }
  for (const { field, value, max } of limits) {
    const rateCheck = await consumeRateLimit('LOGIN_ATTEMPT', field, value, WINDOW_MS, max)
    if (!rateCheck.allowed) {
      await releaseLoginAttempt(attempt)
      logRateLimitExceeded(field === 'ip' ? ip : email, endpoint, getHeader(event, 'user-agent') || undefined)
      setResponseHeader(event, 'Retry-After', rateCheck.retryAfterSeconds!)
      throw createError({
        statusCode: 429,
        statusMessage: `Too many login attempts. Try again in ${Math.ceil(rateCheck.retryAfterSeconds! / 60)} minutes.`
      })
    }
    attempt.keys.push({ field, value })
  }
  return attempt
}

// Takes one recorded attempt back out of each count. Rows for a key are
// interchangeable; SKIP LOCKED keeps concurrent releases off the same row.
export async function releaseLoginAttempt(attempt: LoginAttempt): Promise<void> {
  const windowStart = new Date(Date.now() - WINDOW_MS)
  for (const { field, value } of attempt.keys.splice(0)) {
    try {
      await db
        .deleteFrom('activity_logs')
        .where('id', '=', eb => eb
          .selectFrom('activity_logs')
          .select('id')
          .where('event_type', '=', 'LOGIN_ATTEMPT')
          .where(sql`metadata->>${sql.lit(field)}`, '=', value)
          .where('timestamp', '>', windowStart)
          .orderBy('timestamp', 'desc')
          .limit(1)
          .forUpdate()
          .skipLocked())
        .execute()
    } catch (error) {
      console.error('Failed to release login attempt:', error)
    }
  }
}

let dummyHash: Promise<string> | undefined

// True when `password` matches `hash`. With no hash it still spends one
// compare, so a missing account answers as slowly as a wrong password.
export async function comparePassword(password: string, hash: string | null | undefined): Promise<boolean> {
  if (hash) return await bcrypt.compare(password, hash)
  dummyHash ??= bcrypt.hash(randomUUID(), 12)
  await bcrypt.compare(password, await dummyHash)
  return false
}

// True when `password` is the account's password. A wrong one is logged as a
// login failure against the account's email; a right one releases `attempt`.
export async function checkAccountPassword(
  account: { id: string, email: string },
  password: string,
  userAgent?: string,
  attempt?: LoginAttempt
): Promise<boolean> {
  const row = await db.selectFrom('users').select('password').where('id', '=', account.id).executeTakeFirst()
  const ok = row?.password ? await bcrypt.compare(password, row.password) : false
  if (!ok) logLoginFailed(account.email, userAgent, { reason: 'invalid_password' })
  else if (attempt) await releaseLoginAttempt(attempt)
  return ok
}

// One budget per user across every route that asks for their password again:
// 5 failures, plus 10 attempts reserved atomically so a burst can't all pass.
export async function enforceReauthRateLimit(event: H3Event, userId: string, endpoint: string): Promise<void> {
  const attempts = await consumeRateLimit('REAUTH_ATTEMPT', 'user', userId, WINDOW_MS, 10)
  const rateCheck = attempts.allowed ? await checkRateLimit('REAUTH_FAILED', 'user', userId, WINDOW_MS, 5) : attempts
  if (rateCheck.allowed) return

  logRateLimitExceeded(userId, endpoint, getHeader(event, 'user-agent') || undefined)
  setResponseHeader(event, 'Retry-After', rateCheck.retryAfterSeconds!)
  throw createError({ statusCode: 429, statusMessage: 'Too many attempts. Try again later.' })
}

// Records a wrong password against that budget.
export async function logReauthFailed(userId: string, userAgent?: string): Promise<void> {
  await logEvent({ eventType: 'REAUTH_FAILED', userId, userAgent, metadata: { user: userId } })
}
