import { createHash } from 'node:crypto'
import { describe, it, expect, afterEach } from 'vitest'
import { $fetch, fetch } from '@nuxt/test-utils/e2e'
import jwt from 'jsonwebtoken'
import {
  getHostAdminDb,
  cleanupCoreTestData,
  createTestUser,
  createTestSession
} from '../helpers'

const NATIVE = { 'x-auth-client': 'native' }

function cookieValue(setCookie: string, name: string): string | null {
  const m = setCookie.match(new RegExp(`${name}=([^;]*)`))
  return m && m[1] ? m[1] : null
}

async function browserLogin(email: string, password: string): Promise<{ refresh: string, cookie: string }> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password })
  })
  const setCookie = res.headers.get('set-cookie') || ''
  const refresh = cookieValue(setCookie, 'auth-refresh')!
  return { refresh, cookie: `auth-token=${cookieValue(setCookie, 'auth-token')}; auth-refresh=${refresh}` }
}

const JSON_BODY = { 'content-type': 'application/json' }

async function nativeLogin(email: string, password: string) {
  return await $fetch<{ accessToken: string, refreshToken: string, expiresIn: number }>('/api/auth/login', {
    method: 'POST',
    headers: NATIVE,
    body: { email, password }
  })
}

describe('sessions', () => {
  const sql = getHostAdminDb()

  afterEach(async () => {
    await cleanupCoreTestData(sql)
  })

  it('browser login sets access + refresh cookies and records a web session', async () => {
    const user = await createTestUser(sql, { password: 'pw' })
    const res = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: user.email, password: 'pw' })
    })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.accessToken).toBeUndefined()

    const setCookie = res.headers.get('set-cookie') || ''
    expect(cookieValue(setCookie, 'auth-token')).toBeTruthy()
    expect(cookieValue(setCookie, 'auth-refresh')).toBeTruthy()

    const rows = await sql<{ client: string }[]>`SELECT client FROM sessions WHERE user_id = ${user.id}`
    expect(rows.map(r => r.client)).toEqual(['web'])
  })

  it('native login returns tokens in the body and the bearer token authenticates', async () => {
    const user = await createTestUser(sql, { password: 'pw' })
    const tokens = await nativeLogin(user.email, 'pw')
    expect(tokens.accessToken).toBeTruthy()
    expect(tokens.refreshToken).toBeTruthy()

    const me = await $fetch('/api/auth/me', { headers: { authorization: `Bearer ${tokens.accessToken}` } })
    expect(me.user.id).toBe(user.id)
  })

  it('rejects an access token that has no session id', async () => {
    const user = await createTestUser(sql)
    const legacy = jwt.sign({ userId: user.id, email: user.email, display_name: user.display_name }, process.env.JWT_SECRET!, { expiresIn: '1d' })
    const err = await $fetch('/api/auth/me', { headers: { cookie: `auth-token=${legacy}` } }).catch(e => e)
    expect(err.statusCode).toBe(401)
  })

  it('native refresh rotates the token; the old one works only inside the grace window', async () => {
    const user = await createTestUser(sql, { password: 'pw' })
    const first = await nativeLogin(user.email, 'pw')

    const second = await $fetch<{ accessToken: string, refreshToken: string | null }>('/api/auth/refresh', {
      method: 'POST', headers: NATIVE, body: { refreshToken: first.refreshToken }
    })
    expect(second.accessToken).toBeTruthy()
    expect(second.refreshToken).toBeTruthy()
    expect(second.refreshToken).not.toBe(first.refreshToken)

    // A request that raced the rotation still gets an access token.
    const racer = await $fetch<{ accessToken: string, refreshToken: string | null }>('/api/auth/refresh', {
      method: 'POST', headers: NATIVE, body: { refreshToken: first.refreshToken }
    })
    expect(racer.accessToken).toBeTruthy()
    expect(racer.refreshToken).toBeNull()

    // Replaying the rotated-out token after the grace window revokes the session.
    await sql`UPDATE sessions SET rotated_at = now() - interval '10 minutes' WHERE user_id = ${user.id}`
    const err = await $fetch('/api/auth/refresh', {
      method: 'POST', headers: NATIVE, body: { refreshToken: first.refreshToken }
    }).catch(e => e)
    expect(err.statusCode).toBe(401)
    const rows = await sql`SELECT 1 FROM sessions WHERE user_id = ${user.id}`
    expect(rows.length).toBe(0)
  })

  it('a browser request with only a refresh cookie is refreshed transparently', async () => {
    const user = await createTestUser(sql, { password: 'pw' })
    const login = await fetch('/api/auth/login', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: user.email, password: 'pw' })
    })
    const refresh = cookieValue(login.headers.get('set-cookie') || '', 'auth-refresh')!

    const res = await fetch('/api/auth/me', { headers: { cookie: `auth-refresh=${refresh}` } })
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.user.id).toBe(user.id)

    const setCookie = res.headers.get('set-cookie') || ''
    expect(cookieValue(setCookie, 'auth-token')).toBeTruthy()
    expect(cookieValue(setCookie, 'auth-refresh')).toBe(refresh)
  })

  it('a browser keeps the same refresh token across repeated refreshes', async () => {
    const user = await createTestUser(sql, { password: 'pw' })
    const { refresh } = await browserLogin(user.email, 'pw')

    for (let i = 0; i < 3; i++) {
      const res = await fetch('/api/auth/me', { headers: { cookie: `auth-refresh=${refresh}` } })
      expect(res.status).toBe(200)
      expect(cookieValue(res.headers.get('set-cookie') || '', 'auth-refresh')).toBe(refresh)
    }

    const rows = await sql`SELECT 1 FROM sessions WHERE user_id = ${user.id}`
    expect(rows.length).toBe(1)
  })

  it('a web session accepts its previous refresh token and makes it the current one', async () => {
    const user = await createTestUser(sql, { password: 'pw' })
    const { refresh } = await browserLogin(user.email, 'pw')
    const hash = createHash('sha256').update(refresh).digest('hex')
    await sql`
      UPDATE sessions
      SET refresh_token_hash = 'never-delivered', previous_refresh_token_hash = ${hash}, rotated_at = now() - interval '10 minutes'
      WHERE user_id = ${user.id}
    `

    const res = await fetch('/api/auth/me', { headers: { cookie: `auth-refresh=${refresh}` } })
    expect(res.status).toBe(200)

    const rows = await sql<{ refresh_token_hash: string, previous_refresh_token_hash: string | null }[]>`
      SELECT refresh_token_hash, previous_refresh_token_hash FROM sessions WHERE user_id = ${user.id}
    `
    expect(rows).toEqual([{ refresh_token_hash: hash, previous_refresh_token_hash: null }])

    const logged = await sql`SELECT 1 FROM activity_logs WHERE event_type = 'SESSION_PREVIOUS_TOKEN_ACCEPTED' AND user_id = ${user.id}`
    expect(logged.length).toBe(1)
  })

  it('a web session refuses its previous refresh token a month after it was rotated out', async () => {
    const user = await createTestUser(sql, { password: 'pw' })
    const { refresh } = await browserLogin(user.email, 'pw')
    const hash = createHash('sha256').update(refresh).digest('hex')
    await sql`
      UPDATE sessions
      SET refresh_token_hash = 'never-delivered', previous_refresh_token_hash = ${hash}, rotated_at = now() - interval '31 days'
      WHERE user_id = ${user.id}
    `

    const res = await fetch('/api/auth/me', { headers: { cookie: `auth-refresh=${refresh}` } })
    expect(res.status).toBe(401)

    const rows = await sql<{ refresh_token_hash: string }[]>`SELECT refresh_token_hash FROM sessions WHERE user_id = ${user.id}`
    expect(rows.map(r => r.refresh_token_hash)).toEqual(['never-delivered'])
  })

  it.each([
    ['a password change', (cookie: string) => fetch('/api/profile/password', {
      method: 'PATCH', headers: { cookie, ...JSON_BODY }, body: JSON.stringify({ current_password: 'pw', new_password: 'another-pw-1' })
    })],
    ['signing out the other devices', (cookie: string) => fetch('/api/auth/sessions', { method: 'DELETE', headers: { cookie } })],
    ['confirming it\'s you', (cookie: string) => fetch('/api/auth/reauth', {
      method: 'POST', headers: { cookie, ...JSON_BODY }, body: JSON.stringify({ password: 'pw' })
    })]
  ])('%s gives the browser a new refresh token and the old one stops working', async (_name, act) => {
    const user = await createTestUser(sql, { password: 'pw' })
    const { refresh, cookie } = await browserLogin(user.email, 'pw')

    const res = await act(cookie)
    expect(res.status).toBe(200)
    const renewed = cookieValue(res.headers.get('set-cookie') || '', 'auth-refresh')
    expect(renewed).toBeTruthy()
    expect(renewed).not.toBe(refresh)

    const copy = await fetch('/api/auth/me', { headers: { cookie: `auth-refresh=${refresh}` } })
    expect(copy.status).toBe(401)
    const owner = await fetch('/api/auth/me', { headers: { cookie: `auth-refresh=${renewed}` } })
    expect(owner.status).toBe(200)
  })

  it('a web session refuses a refresh token that was never its own', async () => {
    const user = await createTestUser(sql, { password: 'pw' })
    const { refresh } = await browserLogin(user.email, 'pw')
    const forged = `${refresh.split('.')[0]}.forged`

    const res = await fetch('/api/auth/me', { headers: { cookie: `auth-refresh=${forged}` } })
    expect(res.status).toBe(401)
    expect(res.headers.get('set-cookie') || '').toMatch(/auth-refresh=;/)

    const rows = await sql`SELECT 1 FROM sessions WHERE user_id = ${user.id}`
    expect(rows.length).toBe(1)
  })

  it('logout deletes the session so its refresh token stops working', async () => {
    const user = await createTestUser(sql, { password: 'pw' })
    const tokens = await nativeLogin(user.email, 'pw')

    await $fetch('/api/auth/logout', {
      method: 'POST',
      headers: { ...NATIVE, authorization: `Bearer ${tokens.accessToken}` },
      body: { refreshToken: tokens.refreshToken }
    })

    const err = await $fetch('/api/auth/refresh', {
      method: 'POST', headers: NATIVE, body: { refreshToken: tokens.refreshToken }
    }).catch(e => e)
    expect(err.statusCode).toBe(401)
  })

  it('lists sessions and signs out the other devices', async () => {
    const user = await createTestUser(sql)
    const current = await createTestSession(sql, user)
    await createTestSession(sql, user)

    const list = await $fetch<{ sessions: Array<{ id: string, current: boolean }> }>('/api/auth/sessions', current.auth)
    expect(list.sessions.length).toBe(2)
    expect(list.sessions.find(s => s.current)?.id).toBe(current.sessionId)

    await $fetch('/api/auth/sessions', { method: 'DELETE', ...current.auth })
    const rows = await sql<{ id: string }[]>`SELECT id FROM sessions WHERE user_id = ${user.id}`
    expect(rows.map(r => r.id)).toEqual([current.sessionId])
  })

  it('signing out the other devices drops a pending email change and fires user.sessions.revoked', async () => {
    const user = await createTestUser(sql)
    const current = await createTestSession(sql, user)
    await sql`
      UPDATE users
      SET pending_email = ${`test-core-pending-${Date.now()}@example.com`},
          email_change_token = ${`test-core-token-${Date.now()}`},
          email_change_expires_at = now() + interval '1 hour'
      WHERE id = ${user.id}
    `

    await $fetch('/api/auth/sessions', { method: 'DELETE', ...current.auth })

    const pending = await sql`SELECT pending_email, email_change_token, email_change_expires_at FROM users WHERE id = ${user.id}`
    expect(pending[0]).toEqual({ pending_email: null, email_change_token: null, email_change_expires_at: null })

    const hooks = await sql<{ hook: string }[]>`
      SELECT metadata->>'hook' AS hook FROM activity_logs WHERE event_type = 'TEST_CORE_HOOK' AND user_id = ${user.id}
    `
    expect(hooks.map(h => h.hook)).toEqual(['user.sessions.revoked'])
  })
})
