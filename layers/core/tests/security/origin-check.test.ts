// State-changing requests a browser reports as coming from another origin are
// refused before they reach a handler. The probe route needs a host admin's
// session, so an anonymous request that gets through answers 401.
import { describe, it, expect } from 'vitest'
import { fetch } from '@nuxt/test-utils/e2e'
import { randomUUID } from 'node:crypto'
import { getOauthResource } from '../helpers'

const PROBE = '/api/admin/groups'

function send(method: string, path: string, headers: Record<string, string> = {}) {
  return fetch(path, {
    method,
    headers: { 'content-type': 'application/json', ...headers },
    ...(method === 'GET' ? {} : { body: '{}' })
  })
}

describe('origin check on state-changing requests', () => {
  it.each(['cross-site', 'same-site'])('refuses a write the browser marks %s', async (site) => {
    const res = await send('POST', PROBE, { 'sec-fetch-site': site })
    expect(res.status).toBe(403)
    expect(((await res.json()) as { statusMessage: string }).statusMessage).toBe('Cross-origin request refused')
  })

  it.each(['PATCH', 'PUT', 'DELETE'])('refuses a cross-site %s too', async (method) => {
    expect((await send(method, PROBE, { 'sec-fetch-site': 'cross-site' })).status).toBe(403)
  })

  it.each(['same-origin', 'none'])('lets a write marked %s through', async (site) => {
    expect((await send('POST', PROBE, { 'sec-fetch-site': site })).status).toBe(401)
  })

  it('goes by Origin when the browser sends no Sec-Fetch-Site', async () => {
    const own = new URL(await getOauthResource()).origin
    expect((await send('POST', PROBE, { origin: 'https://elsewhere.example' })).status).toBe(403)
    expect((await send('POST', PROBE, { origin: 'null' })).status).toBe(403)
    expect((await send('POST', PROBE, { origin: own })).status).toBe(401)
  })

  it('trusts Sec-Fetch-Site over Origin', async () => {
    const own = new URL(await getOauthResource()).origin
    expect((await send('POST', PROBE, { 'sec-fetch-site': 'cross-site', 'origin': own })).status).toBe(403)
  })

  it('lets a caller that sends neither header through', async () => {
    expect((await send('POST', PROBE)).status).toBe(401)
  })

  it('never refuses a read', async () => {
    expect((await send('GET', PROBE, { 'sec-fetch-site': 'cross-site', 'origin': 'https://elsewhere.example' })).status).toBe(401)
  })

  it('lets a bearer-token request through', async () => {
    const res = await send('POST', PROBE, { 'sec-fetch-site': 'cross-site', 'authorization': 'Bearer not-a-real-token' })
    expect(res.status).toBe(401)
  })

  it('lets a cross-site write reach a registered path (provider mail webhooks)', async () => {
    const res = await send('POST', `/api/mail/webhooks/${randomUUID()}/wrong-token/events`, {
      'sec-fetch-site': 'cross-site',
      'origin': 'https://elsewhere.example'
    })
    expect(res.status).toBe(404)
  })
})
