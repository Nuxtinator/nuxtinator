// The security headers core puts on its responses: API routes and pages.
// Error responses carry Nitro's own, which forbid framing as well.
import { describe, it, expect } from 'vitest'
import { fetch } from '@nuxt/test-utils/e2e'
import { getOauthResource } from '../helpers'

describe('default security headers', () => {
  it.each(['/api/auth/registration', '/login'])('%s forbids MIME sniffing and framing', async (path) => {
    const res = await fetch(path)
    expect(res.status).toBe(200)
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('content-security-policy')).toBe('frame-ancestors \'none\'')
  })

  it('an error response forbids sniffing and framing too', async () => {
    const res = await fetch('/api/auth/logout', { method: 'POST', headers: { 'sec-fetch-site': 'cross-site' } })
    expect(res.status).toBe(403)
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
    expect(res.headers.get('content-security-policy')).toContain('frame-ancestors \'none\'')
  })

  it('asks for HTTPS only when the site URL is https', async () => {
    const https = (await getOauthResource()).startsWith('https://')
    const res = await fetch('/api/auth/registration')
    expect(res.headers.get('strict-transport-security')).toBe(https ? 'max-age=31536000' : null)
  })
})
