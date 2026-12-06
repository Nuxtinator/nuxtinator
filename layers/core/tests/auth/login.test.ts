import { describe, it, expect, afterEach, afterAll } from 'vitest'
import { $fetch, fetch } from '@nuxt/test-utils/e2e'
import { randomUUID } from 'node:crypto'
import {
  getHostAdminDb,
  cleanupCoreTestData,
  createTestUser,
  getAuthHeaders
} from '../helpers'

// The sign-in limits count per client address; each call gets its own unless
// a test is about one address.
function testIp(): string {
  return `test-${randomUUID()}`
}

async function signIn(email: string, password: unknown, ip: string = testIp()) {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': ip },
    body: JSON.stringify({ email, password })
  })
  const body = await res.json() as { statusMessage?: string, message?: string, success?: boolean }
  return { status: res.status, body }
}

describe('POST /api/auth/login + GET /api/auth/me', () => {
  const sql = getHostAdminDb()

  afterEach(async () => {
    await cleanupCoreTestData(sql)
  })
  it('returns 401 with invalid credentials', async () => {
    const user = await createTestUser(sql, { password: 'rightpw' })
    const err = await $fetch('/api/auth/login', {
      method: 'POST',
      body: { email: user.email, password: 'wrongpw' }
    }).catch(e => e)

    expect(err.statusCode).toBe(401)
  })

  it('returns 400 when the password is not a string', async () => {
    const user = await createTestUser(sql, { password: 'rightpw' })
    expect((await signIn(user.email, 12345678)).status).toBe(400)
    expect((await signIn(user.email, ['rightpw'])).status).toBe(400)
  })

  it('a concurrent burst of wrong passwords from one address gets at most 10 tries at an email', async () => {
    const user = await createTestUser(sql, { password: 'rightpw' })
    const ip = testIp()
    const results = await Promise.all(Array.from({ length: 30 }, (_, i) => signIn(user.email, `wrong-${i}`, ip)))
    const statuses = results.map(r => r.status)
    expect(statuses.filter(s => s === 401).length).toBeLessThanOrEqual(10)
    expect(statuses.filter(s => s === 429).length).toBeGreaterThanOrEqual(20)
  })

  it('one address\'s wrong guesses lock out that address, not the owner signing in from another', async () => {
    const user = await createTestUser(sql, { password: 'rightpw' })
    const guesser = testIp()
    for (let i = 0; i < 10; i++) {
      expect((await signIn(user.email, `wrong-${i}`, guesser)).status).toBe(401)
    }

    expect((await signIn(user.email, 'rightpw', guesser)).status).toBe(429)
    expect((await signIn(user.email, 'rightpw')).status).toBe(200)
  })

  it('successful sign-ins do not use up the failure budget', async () => {
    const user = await createTestUser(sql, { password: 'rightpw' })
    const ip = testIp()
    for (let i = 0; i < 12; i++) {
      expect((await signIn(user.email, 'rightpw', ip)).status).toBe(200)
    }

    // Still the full ten wrong guesses left for this address.
    for (let i = 0; i < 10; i++) {
      expect((await signIn(user.email, `wrong-${i}`, ip)).status).toBe(401)
    }
    expect((await signIn(user.email, 'rightpw', ip)).status).toBe(429)
  })

  it('caps one address at 30 failures across every email it tries', async () => {
    const user = await createTestUser(sql, { password: 'rightpw' })
    const guesser = testIp()
    const results = await Promise.all(Array.from({ length: 30 }, () =>
      signIn(`test-core-nobody-${randomUUID().slice(0, 8)}@example.com`, 'wrongpw', guesser)
    ))
    expect(results.map(r => r.status)).toEqual(Array(30).fill(401))

    expect((await signIn(user.email, 'rightpw', guesser)).status).toBe(429)
    expect((await signIn(user.email, 'rightpw')).status).toBe(200)
  })

  it('caps one email at 20 failures however many addresses they come from', async () => {
    const user = await createTestUser(sql, { password: 'rightpw' })
    const results = await Promise.all(Array.from({ length: 20 }, (_, i) => signIn(user.email, `wrong-${i}`)))
    expect(results.map(r => r.status)).toEqual(Array(20).fill(401))

    expect((await signIn(user.email, 'rightpw')).status).toBe(429)
  })

  it('answers an unknown email, a wrong password and an account that has no password alike', async () => {
    const user = await createTestUser(sql, { password: 'rightpw' })
    const unverified = await createTestUser(sql, { verified: false, password: 'rightpw' })
    const passwordless = await createTestUser(sql)
    await sql`UPDATE users SET password = NULL WHERE id = ${passwordless.id}`

    const answers = [
      await signIn(`test-core-nobody-${randomUUID().slice(0, 8)}@example.com`, 'whatever'),
      await signIn(user.email, 'wrongpw'),
      await signIn(unverified.email, 'wrongpw'),
      await signIn(passwordless.email, 'whatever')
    ].map(r => ({ status: r.status, statusMessage: r.body.statusMessage, message: r.body.message }))

    expect(answers[0]).toEqual({ status: 401, statusMessage: 'Invalid credentials', message: 'Invalid credentials' })
    expect(new Set(answers.map(a => JSON.stringify(a))).size).toBe(1)
  })

  it('tells an unverified account with the right password to verify, and leaves it unverified', async () => {
    const user = await createTestUser(sql, { verified: false, password: 'pw' })
    const err = await $fetch('/api/auth/login', {
      method: 'POST',
      body: { email: user.email, password: 'pw' }
    }).catch(e => e)

    expect(err.statusCode).toBe(401)
    expect(String(err.statusMessage)).toMatch(/verify/i)

    const rows = await sql<{ verified: boolean }[]>`SELECT verified FROM users WHERE id = ${user.id}`
    expect(rows[0]!.verified).toBe(false)
  })

  it('does not count the right password on an unverified account as a failed guess', async () => {
    const user = await createTestUser(sql, { verified: false, password: 'rightpw' })
    const ip = testIp()
    for (let i = 0; i < 12; i++) {
      expect((await signIn(user.email, 'rightpw', ip)).status).toBe(401)
    }

    for (let i = 0; i < 10; i++) {
      expect((await signIn(user.email, `wrong-${i}`, ip)).status).toBe(401)
    }
    expect((await signIn(user.email, 'rightpw', ip)).status).toBe(429)
  })

  it('logs in a verified user and returns user payload + cookie', async () => {
    const user = await createTestUser(sql, { password: 'pw', display_name: 'Login User' })

    // raw fetch (returns a Response) to inspect Set-Cookie. $fetch parses the
    // body but drops the response object, so we use the lower-level helper.
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: user.email, password: 'pw' })
    })

    expect(res.status).toBe(200)
    const data = await res.json()
    expect(data.user.email).toBe(user.email)
    expect(data.success).toBe(true)

    const setCookie = res.headers.get('set-cookie') || ''
    expect(setCookie).toMatch(/auth-token=/)
  })

  it('matches the email case-insensitively', async () => {
    const user = await createTestUser(sql, { email: `test-core-MiXed-${Date.now()}@example.com`, password: 'pw' })
    const res = await $fetch('/api/auth/login', {
      method: 'POST',
      body: { email: user.email.toUpperCase(), password: 'pw' }
    })

    expect(res.user.id).toBe(user.id)
  })

  it('GET /api/auth/me returns 401 without cookie', async () => {
    const err = await $fetch('/api/auth/me').catch(e => e)
    expect(err.statusCode).toBe(401)
  })

  it('GET /api/auth/me returns the user with a valid cookie', async () => {
    const user = await createTestUser(sql, { display_name: 'Me User' })
    const res = await $fetch('/api/auth/me', getAuthHeaders(user))

    expect(res.user.id).toBe(user.id)
    expect(res.user.email).toBe(user.email)
    expect(res.user.display_name).toBe('Me User')
  })
})
