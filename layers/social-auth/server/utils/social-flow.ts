import jwt from 'jsonwebtoken'
import type { H3Event } from 'h3'
import type { SocialProviderId, SocialProfile } from './social-providers'

// Short-lived signed cookies that carry state across the provider redirect
// and across the "what should we call you?" / "enter your password" step. Both are JWTs signed with
// the app's jwtSecret and tagged with a `scope`, so core's session check
// (which rejects scoped tokens) can never mistake one for a session.

export type SocialIntent = 'login' | 'link' | 'reauth'

export interface SocialFlow {
  provider: SocialProviderId
  state: string
  nonce: string
  codeVerifier: string
  intent: SocialIntent
  invite: string | null
  redirect: string | null
  // For link / reauth: the signed-in user and session that started the flow.
  userId: string | null
  sessionId: string | null
}

export interface PendingSignup {
  // What the user still has to give: a display name for a new account, or
  // the password of the existing account the provider is linking to.
  step?: 'name' | 'password'
  provider: SocialProviderId
  profile: SocialProfile
  invite: string | null
  redirect: string | null
  clientId: string | null
  // Apple refresh token, already encrypted with core's secret-crypto.
  refreshTokenEnc: string | null
}

// Prefixed like core's session cookies (NUXT_PUBLIC_COOKIE_PREFIX) so a flow on one
// app doesn't clobber another app's on the same hostname.
const prefixed = (name: string) => `${useRuntimeConfig().public.cookiePrefix || ''}${name}`
const FLOW_COOKIE = () => prefixed('social_auth_flow')
const PENDING_COOKIE = () => prefixed('social_auth_pending')
const FLOW_SCOPE = 'social-auth-flow'
const PENDING_SCOPE = 'social-auth-pending'
const TTL_SECONDS = 10 * 60
// Browsers refuse a cookie over 4096 bytes; the rest is left for its attributes.
const MAX_COOKIE_LENGTH = 4000

// Path=/ and Secure outside development, on set and on delete: a `__Host-`
// cookie prefix makes browsers refuse a cookie without them.
function cookieOpts() {
  return {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'lax' as const,
    path: '/',
    maxAge: TTL_SECONDS
  }
}

function sign(payload: object, scope: string): string {
  return jwt.sign({ data: payload, scope }, useRuntimeConfig().jwtSecret, { expiresIn: TTL_SECONDS })
}

// Sets `payload` as a signed cookie, without its redirect when that would make
// the cookie too big for a browser to keep.
function setSignedCookie(event: H3Event, name: string, payload: SocialFlow | PendingSignup, scope: string): void {
  let token = sign(payload, scope)
  if (name.length + 1 + token.length > MAX_COOKIE_LENGTH) token = sign({ ...payload, redirect: null }, scope)
  setCookie(event, name, token, cookieOpts())
}

function verify<T>(token: string | undefined, scope: string): T | null {
  if (!token) return null
  try {
    const decoded = jwt.verify(token, useRuntimeConfig().jwtSecret) as { data?: T, scope?: string }
    return decoded.scope === scope && decoded.data ? decoded.data : null
  } catch {
    return null
  }
}

export function setFlowCookie(event: H3Event, flow: SocialFlow): void {
  setSignedCookie(event, FLOW_COOKIE(), flow, FLOW_SCOPE)
}

// Reads and clears the flow cookie: each flow can complete once.
export function takeFlowCookie(event: H3Event): SocialFlow | null {
  const flow = verify<SocialFlow>(getCookie(event, FLOW_COOKIE()), FLOW_SCOPE)
  deleteCookie(event, FLOW_COOKIE(), cookieOpts())
  return flow
}

export function setPendingSignup(event: H3Event, pending: PendingSignup): void {
  setSignedCookie(event, PENDING_COOKIE(), pending, PENDING_SCOPE)
}

export function readPendingSignup(event: H3Event): PendingSignup | null {
  return verify<PendingSignup>(getCookie(event, PENDING_COOKIE()), PENDING_SCOPE)
}

export function clearPendingSignup(event: H3Event): void {
  deleteCookie(event, PENDING_COOKIE(), cookieOpts())
}
