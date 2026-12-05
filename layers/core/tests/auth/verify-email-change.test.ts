// Email-change verification flow. The link works only in a browser signed in
// to the account that asked for the change, within an hour of the request. The
// endpoint redirects to the account page with a query string indicating the
// outcome.
import { describe, it, expect, afterEach, beforeEach } from 'vitest'
import { fetch } from '@nuxt/test-utils/e2e'
import { randomUUID } from 'node:crypto'
import {
  getHostAdminDb,
  cleanupCoreTestData,
  createTestUser,
  getAuthHeaders,
  waitForMailTo,
  clearMailhog,
  type TestUser
} from '../helpers'

async function visit(token: string, as?: TestUser) {
  return await fetch(`/api/auth/verify-email-change?token=${encodeURIComponent(token)}`, {
    redirect: 'manual',
    ...(as ? getAuthHeaders(as) : {})
  })
}

describe('GET /api/auth/verify-email-change', () => {
  const sql = getHostAdminDb()

  // A change to `newEmail` requested by `user`, `expiresIn` (a Postgres
  // interval) from now. Null leaves the expiry unset.
  async function pendingChange(user: TestUser, newEmail: string, expiresIn: string | null = '1 hour') {
    const token = randomUUID()
    await sql`
      UPDATE users
      SET pending_email = ${newEmail},
          email_change_token = ${token},
          email_change_expires_at = ${expiresIn === null ? null : sql`now() + ${expiresIn}::interval`}
      WHERE id = ${user.id}
    `
    return token
  }

  async function account(user: TestUser) {
    const rows = await sql<{ email: string, pending_email: string | null, email_change_token: string | null, email_change_expires_at: Date | null }[]>`
      SELECT email, pending_email, email_change_token, email_change_expires_at FROM users WHERE id = ${user.id}
    `
    return { ...rows[0]! }
  }

  const newAddress = () => `test-core-changed-${randomUUID().slice(0, 8)}@example.com`
  const cleared = { pending_email: null, email_change_token: null, email_change_expires_at: null }

  beforeEach(async () => {
    await clearMailhog()
  })

  afterEach(async () => {
    await cleanupCoreTestData(sql)
  })

  it('returns 400 when token is missing', async () => {
    const res = await fetch('/api/auth/verify-email-change', { redirect: 'manual' })
    expect(res.status).toBe(400)
  })

  it('redirects with invalid_token when token is unknown', async () => {
    const res = await visit(randomUUID())
    expect(res.headers.get('location')).toMatch(/invalid_token/)
  })

  it('sends a browser that is not signed in to sign in and back to the link, changing nothing', async () => {
    const user = await createTestUser(sql)
    const newEmail = newAddress()
    const token = await pendingChange(user, newEmail)

    const res = await visit(token)
    const location = new URL(res.headers.get('location')!, 'http://local')
    expect(location.pathname).toBe('/login')
    expect(location.searchParams.get('redirect')).toBe(`/api/auth/verify-email-change?token=${token}`)

    expect(await account(user)).toMatchObject({ email: user.email, pending_email: newEmail, email_change_token: token })
  })

  it('refuses a browser signed in to a different account, changing nothing', async () => {
    const user = await createTestUser(sql)
    const someoneElse = await createTestUser(sql)
    const newEmail = newAddress()
    const token = await pendingChange(user, newEmail)

    const res = await visit(token, someoneElse)
    expect(res.headers.get('location')).toBe('/account?email_change=wrong_account')

    expect(await account(user)).toMatchObject({ email: user.email, pending_email: newEmail, email_change_token: token })
    expect((await account(someoneElse)).email).toBe(someoneElse.email)
  })

  it('redirects with no_pending when user has no pending_email', async () => {
    const user = await createTestUser(sql)
    const token = randomUUID()
    await sql`UPDATE users SET email_change_token = ${token} WHERE id = ${user.id}`

    const res = await visit(token, user)
    expect(res.headers.get('location')).toMatch(/no_pending/)
  })

  it.each([
    ['an hour after it was requested', '-1 second'],
    ['when it carries no expiry', null]
  ])('refuses the link %s and drops the pending change', async (_label, expiresIn) => {
    const user = await createTestUser(sql)
    const token = await pendingChange(user, newAddress(), expiresIn)

    const res = await visit(token, user)
    expect(res.headers.get('location')).toBe('/account?email_change=expired')
    expect(await account(user)).toEqual({ email: user.email, ...cleared })
  })

  it('redirects with email_taken when the new email is now in use by another user', async () => {
    const a = await createTestUser(sql)
    const b = await createTestUser(sql) // collides
    const token = await pendingChange(a, b.email)

    const res = await visit(token, a)
    expect(res.headers.get('location')).toMatch(/email_taken/)

    // Pending fields cleared, original email unchanged
    expect(await account(a)).toEqual({ email: a.email, ...cleared })
  })

  it('successful change flips email, clears pending fields and tells the old address', async () => {
    const user = await createTestUser(sql, { display_name: 'Mover <b>' })
    const newEmail = newAddress()
    const token = await pendingChange(user, newEmail)

    const res = await visit(token, user)
    expect(res.headers.get('location')).toBe('/account?email_change=success')
    expect(await account(user)).toEqual({ email: newEmail, ...cleared })

    const notice = await waitForMailTo(user.email)
    expect(notice.subject).toBe('Your Email Address Was Changed')
    expect(notice.text).toContain(newEmail)
    expect(notice.html).toContain('Mover &lt;b&gt;')
    expect(notice.html).not.toContain('Mover <b>')

    // The link is spent.
    expect((await visit(token, user)).headers.get('location')).toMatch(/invalid_token/)
  })
})
