// Writing to the person who sent an item: the message is saved and queued as
// mail, "wait" puts the item in Pending, an item with no email can't be
// written to, and writing needs feedback.write. Who sent an item can't be
// changed through the records routes.
import { describe, it, expect, afterEach } from 'vitest'
import { $fetch } from '@nuxt/test-utils/e2e'
import {
  getHostAdminDb,
  cleanupFeedbackTestData,
  createFeedbackOrgWith,
  addFeedbackMember,
  withOrgHeader,
  createTestProject,
  submitTestFeedback
} from '../helpers'

describe('feedback messages to the submitter', () => {
  const sql = getHostAdminDb()

  afterEach(async () => {
    await cleanupFeedbackTestData(sql)
  })

  async function setup() {
    const { org, auth } = await createFeedbackOrgWith(sql, ['admin'])
    const h = withOrgHeader(auth, org.slug)
    const project = await createTestProject(sql, { org_id: org.id })
    return { org, h, project }
  }

  async function outboxCount(orgId: string): Promise<number> {
    const [row] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM mail_outbox WHERE org_id = ${orgId}`
    return row!.n
  }

  it('saves the message, queues the email, and with wait moves the item to Pending', async () => {
    const s = await setup()
    const item = await submitTestFeedback(sql, s.project.id, { email: 'test-feedback-reply@example.com' })
    const before = await outboxCount(s.org.id)

    const res = await $fetch<{ message: { direction: string, sentTo: string } }>(`/api/feedback/items/${item}/messages`, {
      method: 'POST',
      body: { body: 'Does it happen in a private window?', wait: true },
      ...s.h
    })
    expect(res.message).toMatchObject({ direction: 'out', sentTo: 'test-feedback-reply@example.com' })

    const [record] = await sql<{ status: string }[]>`SELECT status FROM records_entries WHERE id = ${item}`
    expect(record!.status).toBe('pending')
    const rows = await sql<{ direction: string, body: string, via: string }[]>`SELECT direction, body, via FROM feedback_messages WHERE record_id = ${item}`
    expect(rows).toEqual([{ direction: 'out', body: 'Does it happen in a private window?', via: 'team' }])
    expect(await outboxCount(s.org.id)).toBe(before + 1)
  })

  it('leaves the status alone without wait', async () => {
    const s = await setup()
    const item = await submitTestFeedback(sql, s.project.id)
    await $fetch(`/api/feedback/items/${item}/messages`, { method: 'POST', body: { body: 'Thanks!' }, ...s.h })
    const [record] = await sql<{ status: string }[]>`SELECT status FROM records_entries WHERE id = ${item}`
    expect(record!.status).toBe('new')
  })

  it('400 when the submitter left no email', async () => {
    const s = await setup()
    const item = await submitTestFeedback(sql, s.project.id, { email: null })
    const err = await $fetch(`/api/feedback/items/${item}/messages`, { method: 'POST', body: { body: 'hello' }, ...s.h }).catch(e => e)
    expect(err.statusCode).toBe(400)
    const rows = await sql`SELECT id FROM feedback_messages WHERE record_id = ${item}`
    expect(rows.length).toBe(0)
  })

  it('403 for someone who can read and edit items but lacks feedback.write', async () => {
    const s = await setup()
    const item = await submitTestFeedback(sql, s.project.id)
    const reader = await addFeedbackMember(sql, s.org.id, [])
    for (const permission of ['feedback.access', 'feedback.read', 'feedback.update']) {
      await sql`INSERT INTO user_permission_grants (user_id, permission, org_id) VALUES (${reader.user.id}, ${permission}, ${s.org.id})`
    }
    const rh = withOrgHeader(reader.auth, s.org.slug)

    await $fetch(`/api/feedback/items/${item}/info`, rh)
    const err = await $fetch(`/api/feedback/items/${item}/messages`, { method: 'POST', body: { body: 'hello' }, ...rh }).catch(e => e)
    expect(err.statusCode).toBe(403)
  })

  it('refuses to change who sent an item', async () => {
    const s = await setup()
    const item = await submitTestFeedback(sql, s.project.id)
    const other = await submitTestFeedback(sql, s.project.id)
    const [otherRow] = await sql<{ submitter_id: string }[]>`SELECT submitter_id FROM feedback_items WHERE record_id = ${other}`

    const err = await $fetch(`/api/records/entries/feedback/${item}`, {
      method: 'PATCH',
      body: { fields: { submitter: otherRow!.submitter_id } },
      ...s.h
    }).catch(e => e)
    expect(err.statusCode).toBe(400)
    const [row] = await sql<{ submitter: string }[]>`SELECT data->>'submitter' AS submitter FROM records_entries WHERE id = ${item}`
    expect(row!.submitter).not.toBe(otherRow!.submitter_id)
  })
})
