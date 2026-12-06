// A browser keeps, and clears, a `__Host-` cookie only when it is Secure with
// Path=/ and no Domain. The API tests' server is a development build without
// Secure cookies, so core's production Set-Cookie headers are read here.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { createEvent, getCookie, setCookie, type H3Event } from 'h3'

vi.mock('../../server/utils/database', () => {
  const query: Record<string, unknown> = {}
  for (const step of ['updateTable', 'set', 'where']) query[step] = () => query
  query.execute = async () => []
  return { db: query, sql: {} }
})
vi.mock('#core/app/utils/launcher', () => ({ launcherPath: () => '/dashboard' }))

const { setSessionCookies, clearSessionCookies } = await import('../../server/utils/sessions')
const { setVerifyProof, completeVerification } = await import('../../server/utils/accounts')

const PREFIX = '__Host-test_'

function newEvent(cookie?: string): H3Event {
  const req = new IncomingMessage(new Socket())
  if (cookie) req.headers.cookie = cookie
  return createEvent(req, new ServerResponse(req))
}

interface SentCookie {
  name: string
  value: string
  attributes: string[]
}

function sentCookies(event: H3Event): SentCookie[] {
  return [event.node.res.getHeader('set-cookie') ?? []].flat().map((line) => {
    const [pair, ...attributes] = String(line).split(';').map(part => part.trim())
    const eq = pair!.indexOf('=')
    return { name: pair!.slice(0, eq), value: pair!.slice(eq + 1), attributes: attributes.map(a => a.toLowerCase()) }
  })
}

// What a browser demands of a `__Host-` cookie before it stores or clears it.
function expectHostCompliant(cookie: SentCookie) {
  expect(cookie.name.startsWith('__Host-'), cookie.name).toBe(true)
  expect(cookie.attributes, cookie.name).toContain('secure')
  expect(cookie.attributes, cookie.name).toContain('path=/')
  expect(cookie.attributes.some(a => a.startsWith('domain')), cookie.name).toBe(false)
}

const TOKENS = { accessToken: 'access', refreshToken: 'refresh', expiresIn: 900 }

describe('core cookies under a __Host- cookie prefix', () => {
  beforeEach(() => {
    vi.stubGlobal('useRuntimeConfig', () => ({ public: { cookiePrefix: PREFIX } }))
    vi.stubGlobal('setCookie', setCookie)
    vi.stubGlobal('getCookie', getCookie)
    vi.stubEnv('NODE_ENV', 'production')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('a production build sets and clears the session cookies as __Host- cookies', () => {
    const signIn = newEvent()
    setSessionCookies(signIn, TOKENS)
    const set = sentCookies(signIn)
    expect(set.map(c => c.name)).toEqual([`${PREFIX}auth-token`, `${PREFIX}auth-refresh`])
    set.forEach(expectHostCompliant)

    const signOut = newEvent()
    clearSessionCookies(signOut)
    const cleared = sentCookies(signOut)
    expect(cleared.map(c => c.name)).toEqual([`${PREFIX}auth-token`, `${PREFIX}auth-refresh`])
    for (const cookie of cleared) {
      expectHostCompliant(cookie)
      expect(cookie.attributes).toContain('max-age=0')
    }
  })

  it('the verification proof stays on the sign-in path under a name without the __Host- marker', async () => {
    const opened = newEvent()
    setVerifyProof(opened, 'the-token')
    const [proof] = sentCookies(opened)
    expect(proof!.name).toBe('test_verify-proof')
    expect(proof!.attributes).toEqual(expect.arrayContaining(['secure', 'httponly', 'path=/api/auth/login', 'samesite=strict']))

    // Sign-in reads the proof back under that name, verifies and clears it.
    const signIn = newEvent(`${proof!.name}=${proof!.value}`)
    const verified = await completeVerification(signIn, { id: 'user-1', token_key: 'the-token', token_expires_at: null })
    expect(verified).toBe(true)
    const [spent] = sentCookies(signIn)
    expect(spent!.name).toBe('test_verify-proof')
    expect(spent!.attributes).toEqual(expect.arrayContaining(['secure', 'path=/api/auth/login', 'max-age=0']))
  })

  it('a development build leaves Secure off, so the cookies work over http', () => {
    vi.stubEnv('NODE_ENV', 'development')
    const event = newEvent()
    setSessionCookies(event, TOKENS)
    setVerifyProof(event, 'the-token')
    const cookies = sentCookies(event)
    expect(cookies).toHaveLength(3)
    for (const cookie of cookies) expect(cookie.attributes, cookie.name).not.toContain('secure')
  })
})
