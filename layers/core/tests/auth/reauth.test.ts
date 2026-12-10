import { describe, it, expect, afterEach } from 'vitest'
import { $fetch } from '@nuxt/test-utils/e2e'
import bcrypt from 'bcrypt'
import {
  getHostAdminDb,
  cleanupCoreTestData,
  createTestUser,
  createTestSession
} from '../helpers'

const TEN_MINUTES = 10 * 60 * 1000

describe('step-up re-authentication', () => {
  const sql = getHostAdminDb()

  afterEach(async () => {
    await cleanupCoreTestData(sql)
  })

  it('asks for re-authentication when a sensitive action has no password and the sign-in is stale', async () => {
    const user = await createTestUser(sql)
    const { auth } = await createTestSession(sql, user, { authenticatedAgoMs: TEN_MINUTES })

    const err = await $fetch('/api/profile/account', { method: 'DELETE', body: {}, ...auth }).catch(e => e)
    expect(err.statusCode).toBe(403)
    expect(err.data?.data?.reauth).toBe(true)
  })

  it('POST /api/auth/reauth with the password unlocks sensitive actions', async () => {
    const user = await createTestUser(sql, { password: 'secretpw1' })
    const { auth } = await createTestSession(sql, user, { authenticatedAgoMs: TEN_MINUTES })

    const bad = await $fetch('/api/auth/reauth', { method: 'POST', body: { password: 'nope' }, ...auth }).catch(e => e)
    expect(bad.statusCode).toBe(401)

    await $fetch('/api/auth/reauth', { method: 'POST', body: { password: 'secretpw1' }, ...auth })
    const res = await $fetch('/api/profile/account', { method: 'DELETE', body: {}, ...auth })
    expect(res.success).toBe(true)
    const rows = await sql`SELECT 1 FROM users WHERE id = ${user.id}`
    expect(rows.length).toBe(0)
  })

  it('an account without a password can set one after a recent sign-in', async () => {
    const user = await createTestUser(sql)
    await sql`UPDATE users SET password = NULL WHERE id = ${user.id}`

    const stale = await createTestSession(sql, user, { authenticatedAgoMs: TEN_MINUTES })
    const err = await $fetch('/api/profile/password', { method: 'PATCH', body: { new_password: 'brandnewpw' }, ...stale.auth }).catch(e => e)
    expect(err.statusCode).toBe(403)

    const fresh = await createTestSession(sql, user)
    await $fetch('/api/profile/password', { method: 'PATCH', body: { new_password: 'brandnewpw' }, ...fresh.auth })
    const rows = await sql<{ password: string }[]>`SELECT password FROM users WHERE id = ${user.id}`
    expect(await bcrypt.compare('brandnewpw', rows[0]!.password)).toBe(true)

    // Setting a password signs out the other devices.
    const sessions = await sql<{ id: string }[]>`SELECT id FROM sessions WHERE user_id = ${user.id}`
    expect(sessions.map(s => s.id)).toEqual([fresh.sessionId])
  })

  it('the profile routes that take the current password share the step-up limit of five wrong ones', async () => {
    const user = await createTestUser(sql, { password: 'secretpw1' })
    const { auth } = await createTestSession(sql, user, { authenticatedAgoMs: TEN_MINUTES })
    const newEmail = `test-core-new-${Date.now()}@example.com`

    const wrong = [
      await $fetch('/api/profile/email', { method: 'POST', body: { new_email: newEmail, current_password: 'nope' }, ...auth }).catch(e => e),
      await $fetch('/api/profile/password', { method: 'PATCH', body: { current_password: 'nope', new_password: 'brandnewpw' }, ...auth }).catch(e => e),
      await $fetch('/api/profile/account', { method: 'DELETE', body: { password: 'nope' }, ...auth }).catch(e => e),
      await $fetch('/api/auth/reauth', { method: 'POST', body: { password: 'nope' }, ...auth }).catch(e => e),
      await $fetch('/api/profile/email', { method: 'POST', body: { new_email: newEmail, current_password: 'nope' }, ...auth }).catch(e => e)
    ]
    expect(wrong.map(e => e.statusCode)).toEqual([401, 401, 401, 401, 401])

    // The right password is refused on every one of them until the window passes.
    const locked = [
      await $fetch('/api/profile/email', { method: 'POST', body: { new_email: newEmail, current_password: 'secretpw1' }, ...auth }).catch(e => e),
      await $fetch('/api/profile/password', { method: 'PATCH', body: { current_password: 'secretpw1', new_password: 'brandnewpw' }, ...auth }).catch(e => e),
      await $fetch('/api/profile/account', { method: 'DELETE', body: { password: 'secretpw1' }, ...auth }).catch(e => e),
      await $fetch('/api/auth/reauth', { method: 'POST', body: { password: 'secretpw1' }, ...auth }).catch(e => e)
    ]
    expect(locked.map(e => e.statusCode)).toEqual([429, 429, 429, 429])

    const rows = await sql<{ password: string, pending_email: string | null }[]>`SELECT password, pending_email FROM users WHERE id = ${user.id}`
    expect(await bcrypt.compare('secretpw1', rows[0]!.password)).toBe(true)
    expect(rows[0]!.pending_email).toBeNull()
  })

  it('offers a registered step-up method only to the accounts it is available to', async () => {
    const withPassword = await createTestUser(sql)
    const { auth } = await createTestSession(sql, withPassword)
    const listed = await $fetch<{ reauth: Array<{ id: string }> }>('/api/auth/methods', auth)
    expect(listed.reauth).toEqual([])
    const refused = await $fetch('/api/auth/reauth/test-core-email', { method: 'POST', body: {}, ...auth }).catch(e => e)
    expect(refused.statusCode).toBe(404)

    const noPassword = await createTestUser(sql)
    await sql`UPDATE users SET password = NULL WHERE id = ${noPassword.id}`
    const own = await createTestSession(sql, noPassword, { authenticatedAgoMs: TEN_MINUTES })
    const methods = await $fetch<{ reauth: Array<{ id: string, label: string, icon: string }> }>('/api/auth/methods', own.auth)
    expect(methods.reauth).toEqual([{ id: 'test-core-email', label: 'Email me a link', icon: 'i-lucide-mail' }])

    const started = await $fetch('/api/auth/reauth/test-core-email', { method: 'POST', body: { redirect: '//elsewhere.example/account?x=1' }, ...own.auth })
    expect(started).toEqual({ message: 'Sent, back to /account?x=1' })
    const unknown = await $fetch('/api/auth/reauth/nope', { method: 'POST', body: {}, ...own.auth }).catch(e => e)
    expect(unknown.statusCode).toBe(404)
    const broken = await $fetch('/api/auth/reauth/test-core-broken', { method: 'POST', body: {}, ...own.auth }).catch(e => e)
    expect(broken.statusCode).toBe(404)
  })

  it('starting a step-up method shares the attempt limit and is logged', async () => {
    const user = await createTestUser(sql)
    await sql`UPDATE users SET password = NULL WHERE id = ${user.id}`
    const { auth } = await createTestSession(sql, user, { authenticatedAgoMs: TEN_MINUTES })

    for (let i = 0; i < 10; i++) await $fetch('/api/auth/reauth/test-core-email', { method: 'POST', body: {}, ...auth })
    const limited = await $fetch('/api/auth/reauth/test-core-email', { method: 'POST', body: {}, ...auth }).catch(e => e)
    expect(limited.statusCode).toBe(429)

    const logged = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM activity_logs WHERE event_type = 'REAUTH_METHOD_STARTED' AND user_id = ${user.id} AND metadata->>'method' = 'test-core-email'`
    expect(logged[0]!.n).toBe(10)
  })

  it('lists sign-in methods', async () => {
    const user = await createTestUser(sql)
    const { auth } = await createTestSession(sql, user)
    const res = await $fetch<{ password: boolean, count: number }>('/api/auth/methods', auth)
    expect(res.password).toBe(true)
    expect(res.count).toBeGreaterThanOrEqual(1)
  })
})
