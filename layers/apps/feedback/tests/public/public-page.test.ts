// A submitter's own feedback page, reached by the link in their emails: it
// lists their open items and the conversation, never the team's internal
// notes, takes replies on open items, and stops working when the link is
// replaced.
import { describe, it, expect, afterEach } from 'vitest'
import { $fetch } from '@nuxt/test-utils/e2e'
import { randomBytes } from 'node:crypto'
import {
  getHostAdminDb,
  cleanupFeedbackTestData,
  createFeedbackOrgWith,
  addFeedbackMember,
  withOrgHeader,
  createTestProject,
  submitTestFeedback,
  submitterLinkToken
} from '../helpers'

interface PublicPage {
  name: string
  items: Array<{ id: string, status: string, statusLabel: string, images: Array<{ name: string, url: string }>, messages: Array<{ fromTeam: boolean, body: string }> }>
}

describe('feedback submitter page', () => {
  const sql = getHostAdminDb()

  afterEach(async () => {
    await cleanupFeedbackTestData(sql)
  })

  async function setup() {
    const { org, auth } = await createFeedbackOrgWith(sql, ['admin'])
    const h = withOrgHeader(auth, org.slug)
    const project = await createTestProject(sql, { org_id: org.id })
    const email = 'test-feedback-page@example.com'
    const open = await submitTestFeedback(sql, project.id, { email, name: 'Page Person' })
    const done = await submitTestFeedback(sql, project.id, { email, name: 'Page Person' })
    await $fetch(`/api/records/entries/feedback/${done}`, { method: 'PATCH', body: { fields: { status: 'done' } }, ...h })
    const { token, submitterId } = await submitterLinkToken(auth, org.slug, open)
    return { org, h, project, open, done, token, submitterId }
  }

  it('lists only open items, with team messages and no internal notes', async () => {
    const s = await setup()
    await $fetch(`/api/feedback/items/${s.open}/messages`, { method: 'POST', body: { body: 'We are on it.' }, ...s.h })
    await $fetch(`/api/records/entries/feedback/${s.open}/comments`, { method: 'POST', body: { body: 'test-feedback secret internal note' }, ...s.h })

    const page = await $fetch<PublicPage>(`/api/feedback/public/${s.token}`)
    expect(page.name).toBe('Page Person')
    expect(page.items.map(i => i.id)).toEqual([s.open])
    expect(page.items[0]!.messages).toEqual([expect.objectContaining({ fromTeam: true, body: 'We are on it.' })])
    expect(JSON.stringify(page)).not.toContain('secret internal note')
  })

  it('shows the images they sent, never files the team added', async () => {
    const s = await setup()
    await sql`
      INSERT INTO records_attachments (record_id, field_key, storage_key, filename, mime, size_bytes, org_id)
      VALUES (${s.open}, 'feedback:submission', 'test-feedback/shot.png', 'shot.png', 'image/png', 10, ${s.org.id}),
             (${s.open}, 'attachments', 'test-feedback/team.png', 'team-only.png', 'image/png', 10, ${s.org.id})
    `
    const page = await $fetch<PublicPage>(`/api/feedback/public/${s.token}`)
    expect(page.items[0]!.images.map(i => i.name)).toEqual(['shot.png'])
    expect(JSON.stringify(page)).not.toContain('team-only.png')
  })

  it('404 for a malformed or unknown link', async () => {
    const malformed = await $fetch('/api/feedback/public/not-a-token').catch(e => e)
    expect(malformed.statusCode).toBe(404)
    const unknown = await $fetch(`/api/feedback/public/${randomBytes(32).toString('base64url')}`).catch(e => e)
    expect(unknown.statusCode).toBe(404)
  })

  it('a reply on an open item joins its conversation and brings it back from Pending', async () => {
    const s = await setup()
    await $fetch(`/api/feedback/items/${s.open}/messages`, { method: 'POST', body: { body: 'Which page?', wait: true }, ...s.h })

    const page = await $fetch<PublicPage>(`/api/feedback/public/${s.token}/items/${s.open}/messages`, {
      method: 'POST',
      body: { body: 'The sign-up page.' }
    })
    expect(page.items[0]!.messages.map(m => [m.fromTeam, m.body])).toEqual([[true, 'Which page?'], [false, 'The sign-up page.']])

    const [record] = await sql<{ status: string }[]>`SELECT status FROM records_entries WHERE id = ${s.open}`
    expect(record!.status).toBe('new')
    const [inbound] = await sql<{ direction: string, via: string }[]>`
      SELECT direction, via FROM feedback_messages WHERE record_id = ${s.open} AND direction = 'in'
    `
    expect(inbound).toEqual({ direction: 'in', via: 'link' })
  })

  it('tells whoever wrote to the person about their reply, beside the notify list', async () => {
    const { org, auth, user } = await createFeedbackOrgWith(sql, ['admin'])
    const h = withOrgHeader(auth, org.slug)
    const listed = await addFeedbackMember(sql, org.id, ['member'])
    const project = await createTestProject(sql, { org_id: org.id })
    await sql`UPDATE projects SET post_meta = ${sql.json({ notify_user_ids: [listed.user.id] })} WHERE id = ${project.id}`
    const item = await submitTestFeedback(sql, project.id, { email: 'test-feedback-page@example.com' })
    const { token } = await submitterLinkToken(auth, org.slug, item)
    await $fetch(`/api/feedback/items/${item}/messages`, { method: 'POST', body: { body: 'Which page?' }, ...h })
    await sql`DELETE FROM notifications WHERE org_id = ${org.id}`

    await $fetch(`/api/feedback/public/${token}/items/${item}/messages`, { method: 'POST', body: { body: 'The sign-up page.' } })

    const rows = await sql<{ user_id: string }[]>`
      SELECT user_id FROM notifications WHERE org_id = ${org.id} AND app_id = 'feedback' AND title LIKE '%replied%'
    `
    expect(rows.map(r => r.user_id).sort()).toEqual([user.id, listed.user.id].sort())
  })

  it('404 when replying to a closed item', async () => {
    const s = await setup()
    const err = await $fetch(`/api/feedback/public/${s.token}/items/${s.done}/messages`, {
      method: 'POST',
      body: { body: 'one more thing' }
    }).catch(e => e)
    expect(err.statusCode).toBe(404)
    const rows = await sql`SELECT id FROM feedback_messages WHERE record_id = ${s.done}`
    expect(rows.length).toBe(0)
  })

  it('replacing the link stops the old one', async () => {
    const s = await setup()
    const res = await $fetch<{ linkUrl: string }>(`/api/feedback/submitters/${s.submitterId}/link`, { method: 'POST', ...s.h })
    const fresh = res.linkUrl.split('/feedback/updates/')[1]!
    expect(fresh).not.toBe(s.token)

    const old = await $fetch(`/api/feedback/public/${s.token}`).catch(e => e)
    expect(old.statusCode).toBe(404)
    const page = await $fetch<PublicPage>(`/api/feedback/public/${fresh}`)
    expect(page.items.map(i => i.id)).toEqual([s.open])
  })
})
