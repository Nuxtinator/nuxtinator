// Correcting who sent an item (PATCH /api/feedback/items/:id/submitter): the
// name and address change on the person, a new address gives them a new link,
// an address someone else uses moves the item to them, an emptied address
// detaches the item, and it needs feedback.write.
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

describe('changing who sent a feedback item', () => {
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

  function patch(h: object, item: string, body: { name?: string, email?: string }) {
    return $fetch<{ outcome: string, submitterId: string | null }>(`/api/feedback/items/${item}/submitter`, { method: 'PATCH', body, ...h })
  }

  async function itemRow(item: string) {
    const [row] = await sql<{ submitter_id: string | null, submitter_name: string, data_submitter: string | null }[]>`
      SELECT fi.submitter_id, fi.submitter_name, re.data->>'submitter' AS data_submitter
      FROM feedback_items fi JOIN records_entries re ON re.id = fi.record_id
      WHERE fi.record_id = ${item}
    `
    return row!
  }

  async function submitter(id: string) {
    const [row] = await sql<{ name: string, email: string | null, link_hash: string }[]>`SELECT name, email, link_hash FROM feedback_submitters WHERE id = ${id}`
    return row ?? null
  }

  it('adds an email to an item that had none, so the team can write to them', async () => {
    const s = await setup()
    const item = await submitTestFeedback(sql, s.project.id, { name: 'Ana', email: null })

    const res = await patch(s.h, item, { name: 'Ana Lima', email: 'test-feedback-ana@example.com' })
    expect(res.outcome).toBe('updated')
    const row = await itemRow(item)
    expect(row.submitter_id).toBe(res.submitterId)
    expect(row.data_submitter).toBe(res.submitterId)
    expect(row.submitter_name).toBe('Ana Lima')
    expect(await submitter(res.submitterId!)).toMatchObject({ name: 'Ana Lima', email: 'test-feedback-ana@example.com' })

    const sent = await $fetch<{ message: { sentTo: string } }>(`/api/feedback/items/${item}/messages`, { method: 'POST', body: { body: 'Hi Ana' }, ...s.h })
    expect(sent.message.sentTo).toBe('test-feedback-ana@example.com')

    const [activity] = await sql<{ field_key: string }[]>`SELECT field_key FROM records_activity WHERE record_id = ${item} AND field_key = 'submitter'`
    expect(activity).toBeTruthy()
  })

  it('renames the person on every item they sent', async () => {
    const s = await setup()
    const email = 'test-feedback-rename@example.com'
    const first = await submitTestFeedback(sql, s.project.id, { name: 'Bo', email })
    const second = await submitTestFeedback(sql, s.project.id, { name: 'Bo', email })
    const { submitter_id: id } = await itemRow(first)

    const res = await patch(s.h, first, { name: 'Bo Chen', email })
    expect(res).toEqual({ outcome: 'updated', submitterId: id })
    const info = await $fetch<{ submitter: { name: string } }>(`/api/feedback/items/${second}/info`, s.h)
    expect(info.submitter.name).toBe('Bo Chen')
  })

  it('changes the person\'s address and gives them a new link', async () => {
    const s = await setup()
    const first = await submitTestFeedback(sql, s.project.id, { name: 'Cy', email: 'test-feedback-cy-typo@example.com' })
    const second = await submitTestFeedback(sql, s.project.id, { name: 'Cy', email: 'test-feedback-cy-typo@example.com' })
    const { submitter_id: id } = await itemRow(first)
    const before = await submitter(id!)

    const res = await patch(s.h, first, { name: 'Cy', email: 'test-feedback-cy@example.com' })
    expect(res).toEqual({ outcome: 'updated', submitterId: id })
    const after = await submitter(id!)
    expect(after!.email).toBe('test-feedback-cy@example.com')
    expect(after!.link_hash).not.toBe(before!.link_hash)
    expect((await itemRow(second)).submitter_id).toBe(id)
  })

  it('moves the item to the person who already uses the address, and removes a person left with nothing', async () => {
    const s = await setup()
    const mine = await submitTestFeedback(sql, s.project.id, { name: 'Dee', email: 'test-feedback-dee-old@example.com' })
    const theirs = await submitTestFeedback(sql, s.project.id, { name: 'Dee Park', email: 'test-feedback-dee@example.com' })
    const { submitter_id: oldId } = await itemRow(mine)
    const { submitter_id: targetId } = await itemRow(theirs)

    const res = await patch(s.h, mine, { name: 'Dee', email: 'test-feedback-dee@example.com' })
    expect(res).toEqual({ outcome: 'linked', submitterId: targetId })
    expect(await itemRow(mine)).toMatchObject({ submitter_id: targetId, data_submitter: targetId })
    expect((await submitter(targetId!))!.name).toBe('Dee Park')
    expect(await submitter(oldId!)).toBeNull()
  })

  it('detaches the item when the address is emptied', async () => {
    const s = await setup()
    const item = await submitTestFeedback(sql, s.project.id, { name: 'Eli', email: 'test-feedback-eli@example.com' })

    const res = await patch(s.h, item, { name: 'Eli', email: '' })
    expect(res).toEqual({ outcome: 'detached', submitterId: null })
    expect(await itemRow(item)).toMatchObject({ submitter_id: null, submitter_name: 'Eli', data_submitter: null })
    const info = await $fetch<{ submitter: { name: string, email: string | null } }>(`/api/feedback/items/${item}/info`, s.h)
    expect(info.submitter).toMatchObject({ name: 'Eli', email: null })
  })

  it('400 for a bad address or nothing at all', async () => {
    const s = await setup()
    const item = await submitTestFeedback(sql, s.project.id)
    expect((await patch(s.h, item, { name: 'X', email: 'not an address' }).catch(e => e)).statusCode).toBe(400)
    expect((await patch(s.h, item, { name: '', email: '' }).catch(e => e)).statusCode).toBe(400)
  })

  it('403 without feedback.write', async () => {
    const s = await setup()
    const item = await submitTestFeedback(sql, s.project.id, { email: null })
    const reader = await addFeedbackMember(sql, s.org.id, [])
    for (const permission of ['feedback.access', 'feedback.read', 'feedback.update']) {
      await sql`INSERT INTO user_permission_grants (user_id, permission, org_id) VALUES (${reader.user.id}, ${permission}, ${s.org.id})`
    }
    const err = await patch(withOrgHeader(reader.auth, s.org.slug), item, { name: 'X', email: 'test-feedback-x@example.com' }).catch(e => e)
    expect(err.statusCode).toBe(403)
    expect((await itemRow(item)).submitter_id).toBeNull()
  })
})
