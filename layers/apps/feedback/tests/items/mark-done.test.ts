// Writing to the person as rich text and marking the item done: the message
// keeps its Markdown and a plain-text body, the writer's draft pictures become
// the message's own files, "done" closes the item, and their page keeps the
// finished item with the message, where they can answer it. The pictures open
// through the person's link only.
import { describe, it, expect, afterEach } from 'vitest'
import { $fetch, url } from '@nuxt/test-utils/e2e'
import { randomUUID } from 'node:crypto'
import {
  getHostAdminDb,
  cleanupFeedbackTestData,
  createFeedbackOrgWith,
  withOrgHeader,
  createTestProject,
  submitTestFeedback,
  submitterLinkToken
} from '../helpers'

interface PublicPage {
  items: Array<{
    id: string
    status: string
    finished: boolean
    messages: Array<{ fromTeam: boolean, kind: string, body: string, html: string | null }>
  }>
}

describe('feedback messages that mark the item done', () => {
  const sql = getHostAdminDb()

  afterEach(async () => {
    await cleanupFeedbackTestData(sql)
  })

  async function setup() {
    const { org, user, auth } = await createFeedbackOrgWith(sql, ['admin'])
    const h = withOrgHeader(auth, org.slug)
    const project = await createTestProject(sql, { org_id: org.id })
    const item = await submitTestFeedback(sql, project.id, { email: 'test-feedback-done@example.com', name: 'Done Person' })
    return { org, user, auth, h, project, item }
  }

  async function statusOf(id: string): Promise<string> {
    const [row] = await sql<{ status: string }[]>`SELECT status FROM records_entries WHERE id = ${id}`
    return row!.status
  }

  async function addDraftImage(s: Awaited<ReturnType<typeof setup>>, userId: string): Promise<string> {
    const id = randomUUID()
    await sql`
      INSERT INTO records_attachments (id, record_id, field_key, storage_key, filename, mime, size_bytes, org_id)
      VALUES (${id}, ${s.item}, ${`comment-draft:${userId}`}, ${`test-feedback/${id}.png`}, 'fixed.png', 'image/png', 10, ${s.org.id})
    `
    return id
  }

  it('saves the Markdown with a plain-text body, emails it, and marks the item done', async () => {
    const s = await setup()
    const [before] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM mail_outbox WHERE org_id = ${s.org.id}`

    await $fetch(`/api/feedback/items/${s.item}/messages`, {
      method: 'POST',
      body: { body: 'We fixed the **save** button.', done: true },
      ...s.h
    })
    expect(await statusOf(s.item)).toBe('done')
    const rows = await sql<{ kind: string, body: string, markdown: string }[]>`SELECT kind, body, markdown FROM feedback_messages WHERE record_id = ${s.item}`
    expect(rows).toEqual([{ kind: 'resolution', body: 'We fixed the save button.', markdown: 'We fixed the **save** button.' }])
    const [after] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM mail_outbox WHERE org_id = ${s.org.id}`
    expect(after!.n).toBe(before!.n + 1)
  })

  it('refuses wait and done together', async () => {
    const s = await setup()
    const err = await $fetch(`/api/feedback/items/${s.item}/messages`, { method: 'POST', body: { body: 'hi', wait: true, done: true }, ...s.h }).catch(e => e)
    expect(err.statusCode).toBe(400)
  })

  it('moves the writer\'s own draft pictures to the message, never someone else\'s', async () => {
    const s = await setup()
    const mine = await addDraftImage(s, s.user.id)
    const theirs = await addDraftImage(s, randomUUID())
    const res = await $fetch<{ message: { id: string } }>(`/api/feedback/items/${s.item}/messages`, {
      method: 'POST',
      body: { body: `Fixed.\n\n![fixed](attachment:${mine})\n\n![x](attachment:${theirs})` },
      ...s.h
    })
    const files = await sql<{ id: string, field_key: string }[]>`SELECT id, field_key FROM records_attachments WHERE record_id = ${s.item}`
    expect(files.find(f => f.id === mine)!.field_key).toBe(`feedback:message:${res.message.id}`)
    expect(files.find(f => f.id === theirs)!.field_key).toMatch(/^comment-draft:/)
  })

  it('keeps the finished item on their page with the message, and their answer reopens it', async () => {
    const s = await setup()
    const quiet = await submitTestFeedback(sql, s.project.id, { email: 'test-feedback-done@example.com', name: 'Done Person' })
    await $fetch(`/api/records/entries/feedback/${quiet}`, { method: 'PATCH', body: { fields: { status: 'done' } }, ...s.h })
    await $fetch(`/api/feedback/items/${s.item}/messages`, { method: 'POST', body: { body: 'Fixed. <script>alert(1)</script>', done: true }, ...s.h })
    const { token } = await submitterLinkToken(s.auth, s.org.slug, s.item)

    const page = await $fetch<PublicPage>(`/api/feedback/public/${token}`)
    expect(page.items.map(i => i.id)).toEqual([s.item])
    const item = page.items[0]!
    expect(item).toMatchObject({ status: 'done', finished: true })
    expect(item.messages).toEqual([expect.objectContaining({ fromTeam: true, kind: 'resolution' })])
    expect(item.messages[0]!.html).toContain('&lt;script&gt;')
    expect(item.messages[0]!.html).not.toContain('<script>')

    await sql`DELETE FROM activity_logs WHERE event_type LIKE 'ratelimit.feedback%'`
    await $fetch(`/api/feedback/public/${token}/items/${s.item}/messages`, { method: 'POST', body: { body: 'Still broken on my phone.' } })
    expect(await statusOf(s.item)).toBe('new')

    const closedQuiet = await $fetch(`/api/feedback/public/${token}/items/${quiet}/messages`, { method: 'POST', body: { body: 'hello' } }).catch(e => e)
    expect(closedQuiet.statusCode).toBe(404)
  })

  it('opens a picture the team sent through the person\'s link only', async () => {
    const s = await setup()
    const picture = await addDraftImage(s, s.user.id)
    await $fetch(`/api/feedback/items/${s.item}/messages`, { method: 'POST', body: { body: `![fixed](attachment:${picture})` }, ...s.h })
    const teamFile = randomUUID()
    await sql`
      INSERT INTO records_attachments (id, record_id, field_key, storage_key, filename, mime, size_bytes, org_id)
      VALUES (${teamFile}, ${s.item}, 'attachments', 'test-feedback/team.png', 'team.png', 'image/png', 10, ${s.org.id})
    `
    const { token } = await submitterLinkToken(s.auth, s.org.slug, s.item)
    const other = await submitTestFeedback(sql, s.project.id, { email: 'test-feedback-other@example.com' })
    const { token: otherToken } = await submitterLinkToken(s.auth, s.org.slug, other)

    const ok = await fetch(url(`/api/feedback/public/${token}/files/${picture}`), { redirect: 'manual' })
    expect(ok.status).toBe(302)
    expect(ok.headers.get('location')).toContain('fixed.png')

    for (const [t, f] of [[token, teamFile], [otherToken, picture]] as const) {
      const res = await fetch(url(`/api/feedback/public/${t}/files/${f}`), { redirect: 'manual' })
      expect(res.status).toBe(404)
    }
  })
})
