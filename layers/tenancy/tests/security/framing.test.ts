// A route that is meant to be embedded sets its own framing rule, in a route
// rule or in its handler, and core's default leaves it alone. The route is
// tests/fixtures/framed.ts; its route rule is in global-setup.ts.
import { describe, it, expect } from 'vitest'
import { tenancyFetch as fetch } from '../helpers/server'

describe('overriding the default framing rule', () => {
  it.each(['rule', 'handler'])('a route\'s own %s replaces it, and the other defaults stay', async (how) => {
    const res = await fetch(`/api/test-tenancy-framed/${how}`)
    expect(res.status).toBe(200)
    expect(res.headers.get('content-security-policy')).toBe('frame-ancestors https://embedder.example')
    expect(res.headers.get('x-content-type-options')).toBe('nosniff')
  })

  it('a route that sets none gets the default', async () => {
    const res = await fetch('/api/test-tenancy-framed/plain')
    expect(res.headers.get('content-security-policy')).toBe('frame-ancestors \'none\'')
  })
})
