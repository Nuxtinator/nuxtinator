// Work a connected app must never do for the user: starting a new outbound
// conversation, purging a conversation and clearing a suppression refuse an
// OAuth token, even one that carries the route's permission.
import { describe, it, expect, afterEach } from 'vitest'
import { fetch } from '@nuxt/test-utils/e2e'
import { randomUUID } from 'node:crypto'
import {
  getHostAdminDb,
  cleanupInboxTestData,
  cleanupTestOauthClients,
  createInboxOrgWith,
  createTestOauthToken,
  bearer,
  postInbound
} from '../helpers'

const sql = getHostAdminDb()
afterEach(async () => {
  await cleanupTestOauthClients(sql)
  await cleanupInboxTestData(sql)
})

describe('session-only inbox routes', () => {
  it('refuse an OAuth token that other inbox routes accept, and change nothing', async () => {
    const { org, user, domain } = await createInboxOrgWith(sql)
    const inbound = await postInbound({ recipient: `hello@${domain}`, from: `P <test-inbox-${randomUUID().slice(0, 8)}@sender.example>` })
    const convId = inbound.body.conversation_id as string

    const { token } = await createTestOauthToken(sql, user, ['inbox.access', 'inbox.send'])
    const headers = bearer(token, { 'x-active-org': org.slug, 'content-type': 'application/json' }).headers

    expect((await fetch('/api/inbox/conversations', { headers })).status).toBe(200)

    const attempts: [string, string][] = [
      ['/api/inbox/conversations', JSON.stringify({ toEmail: `test-inbox-${randomUUID().slice(0, 8)}@example.com`, subject: 'Hello', body: 'Hi' })],
      [`/api/inbox/conversations/${convId}/purge`, '{}'],
      [`/api/inbox/suppressions/${randomUUID()}/clear`, '{}']
    ]
    for (const [path, body] of attempts) {
      const res = await fetch(path, { method: 'POST', headers, body })
      expect(res.status, path).toBe(403)
      expect(((await res.json()) as { statusMessage: string }).statusMessage, path).toBe('This route does not accept OAuth tokens.')
    }

    const conversations = await sql<{ id: string }[]>`SELECT id FROM inbox_conversations WHERE org_id = ${org.id}`
    expect(conversations.map(c => c.id)).toEqual([convId])
  })
})
