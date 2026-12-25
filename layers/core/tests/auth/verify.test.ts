// Standalone tests for GET /api/auth/verify. Opening the link verifies
// nothing: it leaves a proof cookie, and signing in with the account's
// password from that browser is what verifies. Also covers the redirect-based
// responses for the error conditions (already-verified, invalid token, expired).
import { describe, it, expect, afterEach, afterAll } from 'vitest'
import { fetch } from '@nuxt/test-utils/e2e'
import { randomUUID } from 'node:crypto'
import {
  getHostAdminDb,
  cleanupCoreTestData,
  createTestUser
} from '../helpers'

// `redirect: 'manual'` so we can assert on the Location header rather than
// following into a 200 HTML page.
async function verifyRaw(token: string, redirect?: string) {
  const query = new URLSearchParams({ token, ...(redirect && { redirect }) })
  return await fetch(`/api/auth/verify?${query}`, { redirect: 'manual' })
}

// The `verify-proof` Set-Cookie line of a response, if it has one.
function proofCookie(res: Response): string | undefined {
  return res.headers.getSetCookie().find(c => c.startsWith('verify-proof='))
}

async function signIn(email: string, password: string, cookie?: string) {
  return await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': `test-${randomUUID()}`, ...(cookie ? { cookie } : {}) },
    body: JSON.stringify({ email, password })
  })
}

// An unverified user whose verification link is still good, and that link's token.
async function unverifiedUser(sql: ReturnType<typeof getHostAdminDb>, password = 'testpassword123') {
  const user = await createTestUser(sql, { verified: false, password })
  const future = new Date(Date.now() + 60_000).toISOString()
  const rows = await sql<{ token_key: string }[]>`UPDATE users SET token_expires_at = ${future} WHERE id = ${user.id} RETURNING token_key`
  return { user, token: rows[0]!.token_key }
}

async function isVerified(sql: ReturnType<typeof getHostAdminDb>, userId: string) {
  const rows = await sql<{ verified: boolean }[]>`SELECT verified FROM users WHERE id = ${userId}`
  return rows[0]!.verified
}

describe('GET /api/auth/verify', () => {
  const sql = getHostAdminDb()

  afterEach(async () => {
    await cleanupCoreTestData(sql)
  })
  it('returns 400 when token is missing', async () => {
    const res = await fetch('/api/auth/verify', { redirect: 'manual' })
    expect(res.status).toBe(400)
  })

  it('returns 404 for an unknown token', async () => {
    const res = await verifyRaw(randomUUID())
    expect(res.status).toBe(404)
  })

  it('redirects with verified=already when user is already verified', async () => {
    const user = await createTestUser(sql, { verified: true })
    const tokenRows = await sql<{ token_key: string }[]>`SELECT token_key FROM users WHERE id = ${user.id}`
    const res = await verifyRaw(tokenRows[0]!.token_key)
    expect(res.status).toBeGreaterThanOrEqual(300)
    expect(res.status).toBeLessThan(400)
    expect(res.headers.get('location')).toMatch(/verified=already/)
  })

  it('redirects with verified=expired when token_expires_at has passed', async () => {
    const user = await createTestUser(sql, { verified: false })
    const past = new Date(Date.now() - 1000).toISOString()
    await sql`UPDATE users SET token_expires_at = ${past} WHERE id = ${user.id}`
    const tokenRows = await sql<{ token_key: string }[]>`SELECT token_key FROM users WHERE id = ${user.id}`

    const res = await verifyRaw(tokenRows[0]!.token_key)
    expect(res.headers.get('location')).toMatch(/verified=expired/)

    // User stays unverified
    const after = await sql<{ verified: boolean }[]>`SELECT verified FROM users WHERE id = ${user.id}`
    expect(after[0]!.verified).toBe(false)
  })

  it.each(['success', 'already', 'expired'])('passes a same-site redirect on with verified=%s and drops any other', async (verified) => {
    const { user, token } = await unverifiedUser(sql)
    if (verified === 'already') await sql`UPDATE users SET verified = true WHERE id = ${user.id}`
    if (verified === 'expired') await sql`UPDATE users SET token_expires_at = now() - interval '1 second' WHERE id = ${user.id}`

    const kept = new URL((await verifyRaw(token, '/some/page?a=1&b=2')).headers.get('location')!, 'http://local')
    expect(kept.pathname).toBe('/login')
    expect(Object.fromEntries(kept.searchParams)).toEqual({ verified, redirect: '/some/page?a=1&b=2' })

    for (const value of [undefined, 'https://evil.example', '//evil.example', '/\\evil.example', '/a\nb', `/${'x'.repeat(4000)}`]) {
      expect((await verifyRaw(token, value)).headers.get('location')).toBe(`/login?verified=${verified}`)
    }
  })

  it('opening the link verifies nothing and leaves a proof only the sign-in route receives', async () => {
    const { user, token } = await unverifiedUser(sql)

    const res = await verifyRaw(token)
    expect(res.headers.get('location')).toMatch(/^\/login\?verified=success/)
    expect(await isVerified(sql, user.id)).toBe(false)

    const cookie = proofCookie(res)!
    expect(cookie).toMatch(/HttpOnly/i)
    expect(cookie).toMatch(/SameSite=Strict/i)
    expect(cookie).toMatch(/Path=\/api\/auth\/login/i)
    expect(cookie).toMatch(/Max-Age=3600/i)
  })

  it('signing in from the browser that opened the link verifies the account', async () => {
    const { user, token } = await unverifiedUser(sql, 'rightpw')
    const cookie = proofCookie(await verifyRaw(token))!.split(';')[0]!

    const res = await signIn(user.email, 'rightpw', cookie)
    expect(res.status).toBe(200)
    expect((await res.json()).user.verified).toBe(true)
    // The proof is spent.
    expect(proofCookie(res)).toMatch(/Max-Age=0/i)

    const after = await sql<{ verified: boolean, token_expires_at: Date | null }[]>`
      SELECT verified, token_expires_at FROM users WHERE id = ${user.id}
    `
    expect(after[0]!.verified).toBe(true)
    expect(after[0]!.token_expires_at).toBeNull()

    // From then on any browser signs in, and the link reports it as done.
    expect((await signIn(user.email, 'rightpw')).status).toBe(200)
    expect((await verifyRaw(token)).headers.get('location')).toMatch(/verified=already/)
  })

  it('the right password without the proof does not verify', async () => {
    const { user, token } = await unverifiedUser(sql, 'rightpw')
    await verifyRaw(token)

    const res = await signIn(user.email, 'rightpw')
    expect(res.status).toBe(401)
    expect(await isVerified(sql, user.id)).toBe(false)
  })

  it('the proof without the right password does not verify', async () => {
    const { user, token } = await unverifiedUser(sql, 'rightpw')
    const cookie = proofCookie(await verifyRaw(token))!.split(';')[0]!

    const res = await signIn(user.email, 'someone-elses-guess', cookie)
    expect(res.status).toBe(401)
    expect((await res.json()).statusMessage).toBe('Invalid credentials')
    expect(await isVerified(sql, user.id)).toBe(false)
  })

  it('the proof for one account\'s link does not verify another account', async () => {
    const mine = await unverifiedUser(sql, 'rightpw')
    const other = await unverifiedUser(sql, 'otherpw')
    const cookie = proofCookie(await verifyRaw(mine.token))!.split(';')[0]!

    const res = await signIn(other.user.email, 'otherpw', cookie)
    expect(res.status).toBe(401)
    expect(await isVerified(sql, other.user.id)).toBe(false)

    // A made-up proof is no better.
    const forged = await signIn(other.user.email, 'otherpw', `verify-proof=${randomUUID()}`)
    expect(forged.status).toBe(401)
    expect(await isVerified(sql, other.user.id)).toBe(false)
  })

  it('a link that expires before the sign-in does not verify', async () => {
    const { user, token } = await unverifiedUser(sql, 'rightpw')
    const cookie = proofCookie(await verifyRaw(token))!.split(';')[0]!
    await sql`UPDATE users SET token_expires_at = now() - interval '1 second' WHERE id = ${user.id}`

    const res = await signIn(user.email, 'rightpw', cookie)
    expect(res.status).toBe(401)
    expect(await isVerified(sql, user.id)).toBe(false)
  })
})
