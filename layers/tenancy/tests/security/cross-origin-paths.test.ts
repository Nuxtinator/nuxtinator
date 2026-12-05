// The routes layers register for writes from other origins get past the
// origin check (their own handlers then answer), and their session-bound
// neighbours don't. Runs against the dev host, which loads every layer.
import { describe, it, expect } from 'vitest'
import { fetch } from '@nuxt/test-utils/e2e'
import { randomUUID } from 'node:crypto'

const REFUSAL = 'Cross-origin request refused'

async function crossSitePost(path: string): Promise<{ status: number, refused: boolean }> {
  const res = await fetch(path, {
    method: 'POST',
    redirect: 'manual',
    headers: { 'content-type': 'application/json', 'sec-fetch-site': 'cross-site', 'origin': 'https://elsewhere.example' },
    body: '{}'
  })
  const text = await res.text()
  return { status: res.status, refused: res.status === 403 && text.includes(REFUSAL) }
}

describe('paths registered for cross-origin writes', () => {
  it.each([
    ['provider mail webhooks', `/api/mail/webhooks/${randomUUID()}/wrong-token/events`],
    ['the feedback widget\'s submit route', '/api/v1/feedback'],
    ['the feedback widget\'s token route', '/api/v1/feedback/token'],
    ['the helpinator widget API', `/api/v1/helpinator/widgets/${randomUUID()}/messages`],
    ['the OAuth token endpoint', '/oauth/token'],
    ['OAuth client registration', '/oauth/register'],
    ['the MCP endpoint', '/mcp'],
    ['Apple\'s sign-in callback', '/api/social-auth/apple/callback'],
    ['the inbox contact-form intake', '/api/inbox/contact']
  ])('%s reaches its handler', async (_name, path) => {
    expect((await crossSitePost(path)).refused).toBe(false)
  })

  it.each([
    ['the feedback widget\'s sign-in approval, which acts on the session', '/api/v1/feedback/authorize'],
    ['a staff inbox route beside the public intake', `/api/inbox/conversations/${randomUUID()}/contact`],
    ['the OAuth consent form', '/oauth/authorize']
  ])('%s is refused', async (_name, path) => {
    expect(await crossSitePost(path)).toEqual({ status: 403, refused: true })
  })
})
