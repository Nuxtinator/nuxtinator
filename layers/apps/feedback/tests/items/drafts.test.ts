// A reply saved as a draft waits on the item for the team: nothing is sent,
// the person's page doesn't show it, its pictures stay with it, and sending it
// takes the pictures and removes it. An AI app saves one through MCP and
// replaces only its own.
import { describe, it, expect, afterEach } from 'vitest'
import { $fetch } from '@nuxt/test-utils/e2e'
import { randomUUID } from 'node:crypto'
import {
  getHostAdminDb,
  cleanupFeedbackTestData,
  createFeedbackOrgWith,
  withOrgHeader,
  createTestProject,
  submitTestFeedback,
  submitterLinkToken,
  issueMcpBearer,
  callMcpTool
} from '../helpers'

interface Draft { markdown: string, then: string | null, clientName: string | null, images: Array<{ id: string }> }

describe('feedback reply drafts', () => {
  const sql = getHostAdminDb()

  afterEach(async () => {
    await cleanupFeedbackTestData(sql)
  })

  async function setup() {
    const { org, user, auth } = await createFeedbackOrgWith(sql, ['admin'])
    const h = withOrgHeader(auth, org.slug)
    const project = await createTestProject(sql, { org_id: org.id })
    const item = await submitTestFeedback(sql, project.id, { email: 'test-feedback-draft@example.com', name: 'Draft Person' })
    return { org, user, auth, h, project, item }
  }

  async function addDraftImage(s: Awaited<ReturnType<typeof setup>>): Promise<string> {
    const id = randomUUID()
    await sql`
      INSERT INTO records_attachments (id, record_id, field_key, storage_key, filename, mime, size_bytes, org_id)
      VALUES (${id}, ${s.item}, ${`comment-draft:${s.user.id}`}, ${`test-feedback/${id}.png`}, 'shot.png', 'image/png', 10, ${s.org.id})
    `
    return id
  }

  async function fileKey(id: string): Promise<string | undefined> {
    const [row] = await sql<{ field_key: string }[]>`SELECT field_key FROM records_attachments WHERE id = ${id}`
    return row?.field_key
  }

  async function outboxCount(orgId: string): Promise<number> {
    const [row] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM mail_outbox WHERE org_id = ${orgId}`
    return row!.n
  }

  it('saves a draft with its picture, sends nothing, and keeps it off the person\'s page', async () => {
    const s = await setup()
    const picture = await addDraftImage(s)
    const before = await outboxCount(s.org.id)

    const saved = await $fetch<{ draft: Draft }>(`/api/feedback/items/${s.item}/draft`, {
      method: 'PUT',
      body: { body: `test-feedback draft words\n\n![shot](attachment:${picture})`, done: true },
      ...s.h
    })
    expect(saved.draft).toMatchObject({ then: 'done', clientName: null, images: [{ id: picture }] })
    expect(await fileKey(picture)).toBe('feedback:draft')
    expect(await outboxCount(s.org.id)).toBe(before)

    const { token } = await submitterLinkToken(s.auth, s.org.slug, s.item)
    expect(JSON.stringify(await $fetch(`/api/feedback/public/${token}`))).not.toContain('test-feedback draft words')

    const list = await $fetch<{ items: Array<{ id: string, hasDraft: boolean }> }>(`/api/feedback/projects/${s.project.id}/items?tab=open`, s.h)
    expect(list.items.find(i => i.id === s.item)?.hasDraft).toBe(true)
  })

  it('sending the draft takes its pictures and removes it', async () => {
    const s = await setup()
    const picture = await addDraftImage(s)
    const body = `Fixed.\n\n![shot](attachment:${picture})`
    await $fetch(`/api/feedback/items/${s.item}/draft`, { method: 'PUT', body: { body, done: true }, ...s.h })

    const res = await $fetch<{ message: { id: string } }>(`/api/feedback/items/${s.item}/messages`, {
      method: 'POST',
      body: { body, done: true, fromDraft: true },
      ...s.h
    })
    expect(await fileKey(picture)).toBe(`feedback:message:${res.message.id}`)
    expect((await $fetch<{ draft: Draft | null }>(`/api/feedback/items/${s.item}/draft`, s.h)).draft).toBeNull()
  })

  it('saving again drops pictures the draft no longer shows, and discarding removes it all', async () => {
    const s = await setup()
    const first = await addDraftImage(s)
    await $fetch(`/api/feedback/items/${s.item}/draft`, { method: 'PUT', body: { body: `![a](attachment:${first})` }, ...s.h })
    await $fetch(`/api/feedback/items/${s.item}/draft`, { method: 'PUT', body: { body: 'No picture now.' }, ...s.h })
    expect(await fileKey(first)).toBeUndefined()

    const second = await addDraftImage(s)
    await $fetch(`/api/feedback/items/${s.item}/draft`, { method: 'PUT', body: { body: `![b](attachment:${second})` }, ...s.h })
    await $fetch(`/api/feedback/items/${s.item}/draft`, { method: 'DELETE', ...s.h })
    expect(await fileKey(second)).toBeUndefined()
    expect((await $fetch<{ draft: Draft | null }>(`/api/feedback/items/${s.item}/draft`, s.h)).draft).toBeNull()
  })

  it('an AI app saves a draft through MCP, replaces its own, and never a teammate\'s', async () => {
    const s = await setup()
    const token = await issueMcpBearer(sql, s.user.id, ['feedback.read', 'feedback.write'])
    const before = await outboxCount(s.org.id)

    const first = await callMcpTool(token, 'feedback_save_draft', { org: s.org.slug, card_id: s.item, body: 'First try.', mark_done: true })
    expect(first.isError, first.content[0]?.text).toBeFalsy()
    const again = await callMcpTool(token, 'feedback_save_draft', { org: s.org.slug, card_id: s.item, body: 'Second try.' })
    expect(again.isError, again.content[0]?.text).toBeFalsy()
    const draft = (await $fetch<{ draft: Draft }>(`/api/feedback/items/${s.item}/draft`, s.h)).draft
    expect(draft.markdown).toBe('Second try.')
    expect(draft.clientName).toBeTruthy()
    expect(await outboxCount(s.org.id)).toBe(before)

    await $fetch(`/api/feedback/items/${s.item}/draft`, { method: 'PUT', body: { body: 'My own words.' }, ...s.h })
    const refused = await callMcpTool(token, 'feedback_save_draft', { org: s.org.slug, card_id: s.item, body: 'Third try.' })
    expect(refused.isError).toBe(true)
    expect((await $fetch<{ draft: Draft }>(`/api/feedback/items/${s.item}/draft`, s.h)).draft.markdown).toBe('My own words.')
  })
})
