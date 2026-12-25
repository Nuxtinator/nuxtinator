// A browser keeps, and clears, a `__Host-` cookie only when it is Secure with
// Path=/ and no Domain. This project's server is a development build without
// Secure cookies, so the flow's production Set-Cookie headers are read here.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { IncomingMessage, ServerResponse } from 'node:http'
import { Socket } from 'node:net'
import { createEvent, deleteCookie, getCookie, setCookie, type H3Event } from 'h3'
import {
  clearPendingSignup,
  readPendingSignup,
  setFlowCookie,
  setPendingSignup,
  takeFlowCookie,
  type PendingSignup,
  type SocialFlow
} from '../server/utils/social-flow'

const PREFIX = '__Host-test_'

const FLOW: SocialFlow = {
  provider: 'google',
  state: 'state',
  nonce: 'nonce',
  codeVerifier: 'verifier',
  intent: 'login',
  invite: null,
  redirect: null,
  userId: null,
  sessionId: null
}

const PENDING: PendingSignup = {
  step: 'name',
  provider: 'google',
  profile: { subject: 'sub-1', email: 'someone@example.com', emailVerified: true, name: null, picture: null },
  invite: null,
  redirect: null,
  clientId: null,
  refreshTokenEnc: null
}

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

describe('social sign-in cookies under a __Host- cookie prefix', () => {
  beforeEach(() => {
    vi.stubGlobal('useRuntimeConfig', () => ({ public: { cookiePrefix: PREFIX }, jwtSecret: 'unit-test-secret' }))
    vi.stubGlobal('setCookie', setCookie)
    vi.stubGlobal('getCookie', getCookie)
    vi.stubGlobal('deleteCookie', deleteCookie)
    vi.stubEnv('NODE_ENV', 'production')
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('a production build sets the flow cookie as a __Host- cookie, and reading it back clears it the same way', () => {
    const start = newEvent()
    setFlowCookie(start, FLOW)
    const [set] = sentCookies(start)
    expect(set!.name).toBe(`${PREFIX}social_auth_flow`)
    expectHostCompliant(set!)

    const callback = newEvent(`${set!.name}=${set!.value}`)
    expect(takeFlowCookie(callback)).toEqual(FLOW)
    const [cleared] = sentCookies(callback)
    expect(cleared!.name).toBe(`${PREFIX}social_auth_flow`)
    expectHostCompliant(cleared!)
    expect(cleared!.attributes).toContain('max-age=0')
  })

  it('a production build sets and clears the pending sign-up cookie as a __Host- cookie', () => {
    const callback = newEvent()
    setPendingSignup(callback, PENDING)
    const [set] = sentCookies(callback)
    expect(set!.name).toBe(`${PREFIX}social_auth_pending`)
    expectHostCompliant(set!)

    const complete = newEvent(`${set!.name}=${set!.value}`)
    expect(readPendingSignup(complete)).toEqual(PENDING)
    clearPendingSignup(complete)
    const [cleared] = sentCookies(complete)
    expect(cleared!.name).toBe(`${PREFIX}social_auth_pending`)
    expectHostCompliant(cleared!)
    expect(cleared!.attributes).toContain('max-age=0')
  })

  it('leaves out a redirect that would make a cookie too big for a browser', () => {
    const redirect = (length: number) => `/${'x'.repeat(length - 1)}`
    const roundTrip = (length: number) => {
      const event = newEvent()
      setFlowCookie(event, { ...FLOW, redirect: redirect(length) })
      setPendingSignup(event, { ...PENDING, redirect: redirect(length) })
      const cookies = sentCookies(event)
      for (const c of cookies) expect(c.name.length + 1 + c.value.length).toBeLessThan(4096)
      const back = newEvent(cookies.map(c => `${c.name}=${c.value}`).join('; '))
      return [takeFlowCookie(back), readPendingSignup(back)]
    }

    expect(roundTrip(2000)).toEqual([{ ...FLOW, redirect: redirect(2000) }, { ...PENDING, redirect: redirect(2000) }])
    expect(roundTrip(4000)).toEqual([FLOW, PENDING])
  })

  it('a development build leaves Secure off, so the flow works over http', () => {
    vi.stubEnv('NODE_ENV', 'development')
    const event = newEvent()
    setFlowCookie(event, FLOW)
    setPendingSignup(event, PENDING)
    const cookies = sentCookies(event)
    expect(cookies).toHaveLength(2)
    for (const cookie of cookies) {
      expect(cookie.attributes, cookie.name).not.toContain('secure')
      expect(cookie.attributes, cookie.name).toContain('path=/')
    }
  })
})
