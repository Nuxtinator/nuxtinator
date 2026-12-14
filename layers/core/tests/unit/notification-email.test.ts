// Notification emails hand the `notification` template their rows as lists of
// links, each link absolute and under its org; the layout escapes them.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { renderEmailTemplate } from '../../server/utils/email-templates'

const sent: { subject?: string, data: Record<string, any> }[] = []

vi.mock('#core/server/utils/database', () => {
  const query: Record<string, unknown> = {}
  for (const step of ['selectFrom', 'select', 'where']) query[step] = () => query
  query.executeTakeFirst = async () => ({ email: 'reader@example.com', display_name: 'Reader' })
  return { db: query }
})
vi.mock('#core/server/utils/app-registry', () => ({ getRegisteredApp: () => ({ title: 'Notes', order: 1 }) }))
vi.mock('#email', () => ({
  sendTemplateEmail: async (mail: { subject?: string, data: Record<string, any> }) => {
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
    expect(sent[0]!.data.sections).toEqual([{
      heading: 'Org',
      lists: [{ heading: 'Notes (1)', items: [{ text: 'A note', url: 'https://app.example/@org/notes/1?a=1&b="><img src=x onerror=alert(1)>' }] }]
    }])
    const { html, text } = renderEmailTemplate('notification', sent[0]!.data)
    expect(html).toContain('<a href="https://app.example/@org/notes/1?a=1&amp;b=&quot;&gt;&lt;img src=x onerror=alert(1)&gt;"')
    expect(html).not.toContain('<img')
    expect(text).toContain('ORG\n\nNotes (1)\n- A note: https://app.example/@org/notes/1')
  })

  it('prefixes an immediate email\'s link with its org', async () => {
    const row = { id: 'n1', user_id: 'user-1', app_id: 'records', title: 'Assigned', body: null, link: '/records/task/r1' }
    await sendImmediateNotificationEmail([row], 'org')
    await sendImmediateNotificationEmail([row], null)

    expect(sent.map(m => m.data.actionUrl)).toEqual([
      'https://app.example/@org/records/task/r1',
      'https://app.example/records/task/r1'
    ])
  })

  it('sends several immediate notifications as one email, grouped by headline', async () => {
    const row = (id: string, title: string, body: string) =>
      ({ id, user_id: 'user-1', app_id: 'records', title, body, link: `/views/subtasks/${id}?card=${id}` })
    await sendImmediateNotificationEmail([
      row('t1', 'Sam assigned you a task', 'Draft plan'),
      row('d1', 'Sam assigned you a deliverable', 'Q1 report'),
      row('t2', 'Sam assigned you a task', 'Book venue')
    ], 'org')

    expect(sent).toHaveLength(1)
    const mail = sent[0]!
    expect(mail.subject).toBe('Sam assigned you a task and 2 more')
    expect(mail.data.sections).toEqual([{
      lists: [
        { heading: 'Sam assigned you a task (2)', items: [
          { text: 'Draft plan', url: 'https://app.example/@org/views/subtasks/t1?card=t1' },
          { text: 'Book venue', url: 'https://app.example/@org/views/subtasks/t2?card=t2' }
        ] },
        { heading: 'Sam assigned you a deliverable', items: [{ text: 'Q1 report', url: 'https://app.example/@org/views/subtasks/d1?card=d1' }] }
      ]
    }])
  })
})
