// The `redirect` a browser sign-in starts with, as the flow cookie carries it.
import { describe, it, expect, inject } from 'vitest'
import jwt from 'jsonwebtoken'

async function startedWith(redirect: string): Promise<string | null> {
  const url = `${inject('socialAuthUrl').replace(/\/$/, '')}/api/social-auth/google/start?${new URLSearchParams({ redirect })}`
  const res = await fetch(url, { redirect: 'manual' })
  expect(res.status).toBe(302)
  expect(res.headers.get('location')).toMatch(/^https:\/\/accounts\.google\.com\//)
  const cookie = res.headers.getSetCookie().find(c => c.includes('social_auth_flow='))!
  const { data } = jwt.decode(cookie.split(';')[0]!.split('=')[1]!) as { data: { redirect: string | null } }
  return data.redirect
}

describe('GET /api/social-auth/:provider/start redirect', () => {
  it.each(['/some/page?a=1&b=2#top', `/long?state=${'s'.repeat(1500)}`])('keeps a path on this site whole', async (redirect) => {
    expect(await startedWith(redirect)).toBe(redirect)
  })

  it.each(['https://evil.example', '//evil.example', '/\\evil.example', '/./\\evil.example', '/.//evil.example', '/a\nb', 'page', `/${'x'.repeat(4000)}`])('starts without one that leaves the site or is too long', async (redirect) => {
    expect(await startedWith(redirect)).toBeNull()
  })
})
