// The digest email builds its own HTML from notification rows, and the
// `notification` template sends it as it is: a row's link must stay in its href.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const sent: { data: Record<string, string> }[] = []

vi.mock('#core/server/utils/database', () => {
  const query: Record<string, unknown> = {}
  for (const step of ['selectFrom', 'select', 'where']) query[step] = () => query
  query.executeTakeFirst = async () => ({ email: 'reader@example.com', display_name: 'Reader' })
  return { db: query }
})
vi.mock('#core/server/utils/app-registry', () => ({ getRegisteredApp: () => ({ title: 'Notes', order: 1 }) }))
vi.mock('#email', () => ({
  sendTemplateEmail: async (mail: { data: Record<string, string> }) => {
    sent.push(mail)
    return true
  }
}))

const { sendImmediateNotificationEmail, sendNotificationDigestEmail } = await import('../../server/utils/notification-email')

describe('notification digest email', () => {
  beforeEach(() => {
    sent.length = 0
    vi.stubGlobal('useRuntimeConfig', () => ({ public: { siteUrl: 'https://app.example' } }))
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  it('escapes a notification\'s link inside its href', async () => {
    await sendNotificationDigestEmail('user-1', [{
      org: { name: 'Org', slug: 'org' },
      rows: [{ id: 'n1', user_id: 'user-1', app_id: 'notes', title: 'A note', body: null, link: '/notes/1?a=1&b="><img src=x onerror=alert(1)>' }]
    }])

    expect(sent).toHaveLength(1)
    const html = sent[0]!.data.message!
    expect(html).toContain('<a href="https://app.example/@org/notes/1?a=1&amp;b=&quot;&gt;&lt;img src=x onerror=alert(1)&gt;" style="color:#000000">A note</a>')
    expect(html).not.toContain('<img')
  })

  it('prefixes an immediate email\'s link with its org', async () => {
    const row = { id: 'n1', user_id: 'user-1', app_id: 'records', title: 'Assigned', body: null, link: '/records/task/r1' }
    await sendImmediateNotificationEmail(row, 'org')
    await sendImmediateNotificationEmail(row, null)

    expect(sent.map(m => m.data.actionUrl)).toEqual([
      'https://app.example/@org/records/task/r1',
      'https://app.example/records/task/r1'
    ])
  })
})
