// POST /api/profile/email: asking to change the account's email address. The
// change waits, for an hour, on a link mailed to the new address.
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { $fetch } from '@nuxt/test-utils/e2e'
import { randomUUID } from 'node:crypto'
import {
  getHostAdminDb,
  cleanupCoreTestData,
  createTestUser,
  createTestSession,
  waitForMailTo,
  extractTokenFromBody,
  clearMailhog,
  type AuthHeaders
} from '../helpers'

const PASSWORD = 'secretpw1'
const HOUR = 60 * 60 * 1000

describe('POST /api/profile/email', () => {
  const sql = getHostAdminDb()

  beforeEach(async () => {
    await clearMailhog()
  })

  afterEach(async () => {
    await cleanupCoreTestData(sql)
  })

  const newAddress = () => `test-core-new-${randomUUID().slice(0, 8)}@example.com`

  async function signedIn() {
    const user = await createTestUser(sql, { password: PASSWORD })
    const { auth } = await createTestSession(sql, user)
    return { user, auth }
  }

  async function request(auth: AuthHeaders, new_email: string) {
    return await $fetch<{ success: boolean, message: string }>('/api/profile/email', {
      method: 'POST',
      body: { new_email, current_password: PASSWORD },
      ...auth
    })
  }

  async function pending(userId: string) {
    const rows = await sql<{ pending_email: string | null, email_change_token: string | null, email_change_expires_at: Date | null }[]>`
      SELECT pending_email, email_change_token, email_change_expires_at FROM users WHERE id = ${userId}
    `
    return { ...rows[0]! }
  }

  // The origin of the first link in `text` whose path contains `path`.
  function linkOrigin(text: string, path: string): string {
    return new URL(text.split(/\s+/).find(word => word.startsWith('http') && word.includes(path))!).origin
  }

  it('keeps the change pending for an hour and mails the new address a link on the site URL', async () => {
    const { user, auth } = await signedIn()
    const newEmail = newAddress()

    const res = await request(auth, newEmail)
    expect(res).toEqual({ success: true, message: 'Verification email sent to new address' })

    const row = await pending(user.id)
    expect(row.pending_email).toBe(newEmail)
    const ttl = new Date(row.email_change_expires_at!).getTime() - Date.now()
    expect(ttl).toBeGreaterThan(HOUR - 60_000)
    expect(ttl).toBeLessThanOrEqual(HOUR)

    const msg = await waitForMailTo(newEmail)
    expect(extractTokenFromBody(msg.body, 'token')).toBe(row.email_change_token)

    // The link sits on the same origin as the other links core emails.
    await $fetch('/api/auth/forgot-password', { method: 'POST', body: { email: user.email } })
    const reset = await waitForMailTo(user.email)
    expect(linkOrigin(msg.text, '/api/auth/verify-email-change')).toBe(linkOrigin(reset.text, '/reset-password'))
  })

  it('answers the same when the new address already has an account, and sends and stores nothing', async () => {
    const { user, auth } = await signedIn()
    const taken = await createTestUser(sql)

    const res = await request(auth, taken.email.toUpperCase())
    expect(await pending(user.id)).toEqual({ pending_email: null, email_change_token: null, email_change_expires_at: null })
    await expect(waitForMailTo(taken.email, 1500)).rejects.toThrow(/No mail/)

    expect(res).toEqual(await request(auth, newAddress()))
  })

  it('allows five requests an hour per user', async () => {
    const { auth } = await signedIn()
    for (let i = 0; i < 5; i++) {
      expect((await request(auth, newAddress())).success).toBe(true)
    }

    const sixth = await request(auth, newAddress()).catch(e => e)
    expect(sixth.statusCode).toBe(429)

    // Someone else is not held back by it.
    const other = await signedIn()
    expect((await request(other.auth, newAddress())).success).toBe(true)
  })

  it.each([
    ['two addresses', `${newAddress()},${newAddress()}`],
    ['an address with a display name', 'Eve <test-core-eve@example.com>'],
    ['an address with a line break inside', 'test-core-eve@example.com\nbcc:x@example.com']
  ])('returns 400 for %s', async (_label, new_email) => {
    const { user, auth } = await signedIn()
    const err = await request(auth, new_email).catch(e => e)
    expect(err.statusCode).toBe(400)
    expect((await pending(user.id)).pending_email).toBeNull()
  })

  it('a password change drops the pending change', async () => {
    const { user, auth } = await signedIn()
    await request(auth, newAddress())
    expect((await pending(user.id)).pending_email).not.toBeNull()

    await $fetch('/api/profile/password', {
      method: 'PATCH',
      body: { current_password: PASSWORD, new_password: 'brandnewpw' },
      ...auth
    })
    expect(await pending(user.id)).toEqual({ pending_email: null, email_change_token: null, email_change_expires_at: null })
  })
})
