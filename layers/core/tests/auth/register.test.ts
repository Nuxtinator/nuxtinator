import { describe, it, expect, afterEach, afterAll, beforeEach } from 'vitest'
import { $fetch, fetch } from '@nuxt/test-utils/e2e'
import { randomUUID } from 'node:crypto'
import {
  getHostAdminDb,
  cleanupCoreTestData,
  waitForMailTo,
  extractTokenFromBody,
  clearMailhog
} from '../helpers'

// Each call gets its own synthetic IP so the per-IP rate limiter
// (10/15min) doesn't trip across tests. cleanupCoreTestData wipes any
// residual REGISTER_ATTEMPT rows whose ip matches `test-*` between runs.
function testIp(): string {
  return `test-${randomUUID()}`
}

async function register(body: Record<string, unknown>) {
  return await $fetch<Record<string, unknown>>('/api/auth/register', {
    method: 'POST',
    headers: { 'x-forwarded-for': testIp() },
    body
  })
}

// An existing account, so a registration is not the first user's (who is
// signed in at once instead of being sent a verification email).
async function seedFirstUser(sql: ReturnType<typeof getHostAdminDb>) {
  await sql`
    INSERT INTO users (id, email, password, display_name, verified, is_admin, token_key)
    VALUES (${randomUUID()}, ${'test-core-seed-' + randomUUID().slice(0, 8) + '@example.com'},
            'x', 'Seed', true, true, ${randomUUID()})
  `
}

// The confirmation link in a verification email's plain text.
function verifyLink(text: string): URL {
  return new URL(text.match(/https?:\/\/\S+\/api\/auth\/verify\?\S+/)![0])
}

describe('POST /api/auth/register', () => {
  const sql = getHostAdminDb()

  beforeEach(async () => {
    await clearMailhog()
  })

  afterEach(async () => {
    await cleanupCoreTestData(sql)
  })
  it('keys the rate limit on the proxy-resolved client IP, not a spoofed leftmost entry', async () => {
    const client = testIp()
    const statuses: number[] = []
    for (let i = 0; i < 11; i++) {
      const res = await $fetch('/api/auth/register', {
        method: 'POST',
        // A client-supplied fake address sits left of what the trusted proxy appended.
        headers: { 'x-forwarded-for': `203.0.113.${i}, ${client}` },
        body: { email: `test-core-${randomUUID().slice(0, 8)}@example.com`, password: 'password123', display_name: 'Rate Test' }
      }).then(() => 200, e => e.statusCode)
      statuses.push(res)
    }
    expect(statuses.slice(0, 10).every(s => s !== 429)).toBe(true)
    expect(statuses[10]).toBe(429)
  })

  it('returns 400 when fields are missing', async () => {
    const err = await $fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'x-forwarded-for': testIp() },
      body: { email: `test-core-${randomUUID().slice(0, 8)}@example.com` }
    }).catch(e => e)

    expect(err.statusCode).toBe(400)
  })

  it('stores the email lowercased', async () => {
    const id = randomUUID().slice(0, 8)
    await $fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'x-forwarded-for': testIp() },
      body: { email: ` TEST-CORE-REG-${id}@Example.com `, password: 'testpassword123', display_name: 'Reg User' }
    })

    const rows = await sql`SELECT email FROM users WHERE lower(email) = ${`test-core-reg-${id}@example.com`}`
    expect(rows.map(r => r.email)).toEqual([`test-core-reg-${id}@example.com`])
  })

  it('creates an unverified user, sends verification email, and the token verifies', async () => {
    // Pre-condition: there must be an existing user so the new one is NOT
    // first-user (first-user gets auto-verified + auto-logged-in, which is a
    // separate code path).
    await seedFirstUser(sql)

    const email = `test-core-reg-${randomUUID().slice(0, 8)}@example.com`
    const res = await $fetch('/api/auth/register', {
      method: 'POST',
      headers: { 'x-forwarded-for': testIp() },
      body: { email, password: 'testpassword123', display_name: 'Reg User' }
    })

    expect(res.success).toBe(true)
    expect(res.requiresVerification).toBe(true)
    expect(res.autoLoggedIn).toBe(false)

    const rows = await sql<{ verified: boolean, token_key: string }[]>`
      SELECT verified, token_key FROM users WHERE email = ${email}
    `
    expect(rows.length).toBe(1)
    expect(rows[0]!.verified).toBe(false)

    const msg = await waitForMailTo(email)
    const token = extractTokenFromBody(msg.body, 'token')
    expect(token).toBe(rows[0]!.token_key)

    // Opening the link, then signing in from the same browser, verifies.
    const click = await fetch(`/api/auth/verify?token=${token}`, { redirect: 'manual' })
    expect(click.headers.get('location')).toMatch(/^\/login/)
    const proof = click.headers.getSetCookie().find(c => c.startsWith('verify-proof='))!.split(';')[0]!
    const login = await $fetch<{ success: boolean }>('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': testIp(), 'cookie': proof },
      body: { email, password: 'testpassword123' }
    })
    expect(login.success).toBe(true)
    const after = await sql<{ verified: boolean }[]>`SELECT verified FROM users WHERE email = ${email}`
    expect(after[0]!.verified).toBe(true)
  })

  it('answers the same for an address that already has an account, creates nothing, and tells that address', async () => {
    await seedFirstUser(sql)
    const email = `test-core-dup-${randomUUID().slice(0, 8)}@example.com`
    const first = await register({ email, password: 'testpassword123', display_name: 'First' })
    await waitForMailTo(email)
    await clearMailhog()

    const second = await register({ email, password: 'adifferentpassword', display_name: 'Second' })
    expect(second).toEqual(first)

    const rows = await sql<{ display_name: string, verified: boolean }[]>`SELECT display_name, verified FROM users WHERE lower(email) = ${email}`
    expect(rows).toEqual([{ display_name: 'First', verified: false }])
    const wrongPassword = await $fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'x-forwarded-for': testIp() },
      body: { email, password: 'adifferentpassword' }
    }).catch(e => e)
    expect(wrongPassword.statusMessage).toBe('Invalid credentials')

    const note = await waitForMailTo(email)
    expect(note.subject).toBe('You Already Have an Account')
    expect(note.text).toMatch(/\/login\b/)
    expect(note.text).toMatch(/\/login\?view=reset/)
    expect(note.body).not.toMatch(/[?&]token=/)
  })

  it.each([
    ['a path with a query', '/some/page?a=1&b=2'],
    ['an OAuth request with the longest state', `/oauth/continue?to=${encodeURIComponent(`/oauth/authorize?scope=a+b&state=${'s'.repeat(2048)}`)}`]
  ])('carries %s through the verification link to the login page', async (_label, redirect) => {
    await seedFirstUser(sql)
    const email = `test-core-redir-${randomUUID().slice(0, 8)}@example.com`
    const res = await register({ email, password: 'testpassword123', display_name: 'Reg User', redirect })
    expect(res.requiresVerification).toBe(true)

    const link = verifyLink((await waitForMailTo(email)).text)
    expect(link.searchParams.get('redirect')).toBe(redirect)

    const click = await fetch(link.pathname + link.search, { redirect: 'manual' })
    const login = new URL(click.headers.get('location')!, 'http://local')
    expect(login.pathname).toBe('/login')
    expect(login.searchParams.get('verified')).toBe('success')
    expect(login.searchParams.get('redirect')).toBe(redirect)
  })

  it.each([
    ['no redirect', undefined],
    ['a full URL', 'https://evil.example/x'],
    ['a protocol-relative URL', '//evil.example'],
    ['a backslash URL', '/\\evil.example'],
    ['a line break', '/page\r\nX: y'],
    ['an over-long path', `/${'x'.repeat(4000)}`],
    ['a value that is not a string', { path: '/page' }]
  ])('signs up with only the token in the link for %s', async (_label, redirect) => {
    await seedFirstUser(sql)
    const email = `test-core-redir-${randomUUID().slice(0, 8)}@example.com`
    const res = await register({ email, password: 'testpassword123', display_name: 'Reg User', redirect })
    expect(res.requiresVerification).toBe(true)

    const link = verifyLink((await waitForMailTo(email)).text)
    expect([...link.searchParams.keys()]).toEqual(['token'])
  })

  it('answers the same for an existing address when a redirect is sent', async () => {
    await seedFirstUser(sql)
    const body = { email: `test-core-dup-${randomUUID().slice(0, 8)}@example.com`, password: 'testpassword123', display_name: 'First', redirect: '/some/page' }
    const first = await register(body)
    expect(await register(body)).toEqual(first)
  })

  it('sends the first user to the redirect, or to the default page without a valid one', async () => {
    const signUpFirst = async (redirect?: string) => {
      const res = await register({ email: `test-core-first-${randomUUID().slice(0, 8)}@example.com`, password: 'testpassword123', display_name: 'First', redirect })
      expect(res.autoLoggedIn).toBe(true)
      await cleanupCoreTestData(sql)
      return res.redirect
    }

    const fallback = await signUpFirst()
    expect(await signUpFirst('/some/page?a=1&b=2')).toBe('/some/page?a=1&b=2')
    expect(await signUpFirst('//evil.example')).toBe(fallback)
  })

  it('stops sending the already-have-an-account note after three in a day', async () => {
    const email = `test-core-dup-${randomUUID().slice(0, 8)}@example.com`
    await sql`
      INSERT INTO users (id, email, password, display_name, verified, token_key)
      VALUES (${randomUUID()}, ${email}, 'x', 'Owner', true, ${randomUUID()})
    `

    for (let i = 0; i < 3; i++) {
      await clearMailhog()
      await register({ email, password: 'testpassword123', display_name: 'Again' })
      await waitForMailTo(email)
    }

    await clearMailhog()
    const fourth = await register({ email, password: 'testpassword123', display_name: 'Again' })
    expect(fourth.requiresVerification).toBe(true)
    await expect(waitForMailTo(email, 1500)).rejects.toThrow(/No mail/)
  })

  it.each([
    ['a password that is not a string', { password: 12345678 }],
    ['a display name that is not a string', { display_name: { toString: 'x' } }],
    ['a display name over 100 characters', { display_name: 'x'.repeat(101) }],
    ['a display name with a line break', { display_name: 'Eve\r\nBcc: someone@example.com' }],
    ['a display name with a control character', { display_name: 'Eve\u0000Null' }],
    ['two addresses', { email: `test-core-a-${randomUUID().slice(0, 8)}@example.com,test-core-b@example.com` }],
    ['an address with a display name', { email: 'Eve <test-core-eve@example.com>' }],
    ['an address with a space inside', { email: 'test-core eve@example.com' }],
    ['an address with a line break inside', { email: 'test-core-eve@example.com\nbcc:x@example.com' }],
    ['an address over 254 characters', { email: `test-core-${'x'.repeat(250)}@example.com` }]
  ])('returns 400 for %s and creates no account', async (_label, override) => {
    const body = { email: `test-core-bad-${randomUUID().slice(0, 8)}@example.com`, password: 'testpassword123', display_name: 'Reg User', ...override }
    const err = await register(body).catch(e => e)

    expect(err.statusCode).toBe(400)
    expect(await sql`SELECT 1 FROM users WHERE lower(email) = ${body.email.toLowerCase()}`).toHaveLength(0)
  })

  it('escapes the display name in the verification email', async () => {
    await seedFirstUser(sql)
    const email = `test-core-esc-${randomUUID().slice(0, 8)}@example.com`
    await register({ email, password: 'testpassword123', display_name: '<a href="https://evil.example">Click</a> & win' })

    const msg = await waitForMailTo(email)
    expect(msg.html).toContain('&lt;a href=&quot;https://evil.example&quot;&gt;Click&lt;/a&gt; &amp; win')
    expect(msg.html).not.toContain('<a href="https://evil.example">')
  })
})
