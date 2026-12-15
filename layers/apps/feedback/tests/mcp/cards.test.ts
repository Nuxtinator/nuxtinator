// The card tools work on feedback items: a column is an item's status, so
// listing a column and moving a card read and change the item's status.
import { describe, it, expect, afterEach } from 'vitest'
import {
  getHostAdminDb,
  cleanupFeedbackTestData,
  createFeedbackUser,
  createFeedbackOrg,
  addTestMembership,
  issueMcpBearer,
  callMcpTool,
  submitTestFeedback
} from '../helpers'

const sql = getHostAdminDb()

describe('MCP feedback card tools', () => {
  afterEach(async () => {
    await cleanupFeedbackTestData(sql)
  })

  it('lists a column and moves a card through to DONE', async () => {
    const user = await createFeedbackUser(sql)
    const org = await createFeedbackOrg(sql)
    await addTestMembership(sql, { user_id: user.id, org_id: org.id, roles: ['admin'] })
    const token = await issueMcpBearer(sql, user.id, ['feedback.read', 'feedback.write'])

    const project = await callMcpTool(token, 'feedback_create_project', { org: org.slug, name: 'test-feedback-mcp-cards' })
    const projectId = project.structuredContent?.id as string
    const created = await callMcpTool(token, 'feedback_create_card', {
      org: org.slug,
      project_id: projectId,
      title: 'Approved work',
      column: 'TODO',
      post_type: 'bug',
      post_meta: { plan: '1. Fix it', repo: 'acme/web' }
    })
    expect(created.isError, created.content[0]?.text).toBeFalsy()
    const cardId = created.structuredContent?.id as string

    const read = await callMcpTool(token, 'feedback_get_card', { org: org.slug, card_id: cardId })
    expect(read.content[0]!.text).toContain(`**Added by:** ${user.display_name} (via MCP)`)
    expect(read.structuredContent).toMatchObject({ created_by: user.display_name })

    const todo = await callMcpTool(token, 'feedback_list_cards', { org: org.slug, project_id: projectId, column: 'TODO' })
    const cards = todo.structuredContent?.cards as Array<{ id: string, column: string, post_type: string, post_meta: Record<string, unknown> }>
    expect(cards.map(c => c.id)).toEqual([cardId])
    expect(cards[0]).toMatchObject({ column: 'TODO', post_type: 'bug', post_meta: { plan: '1. Fix it', repo: 'acme/web' } })

    const moved = await callMcpTool(token, 'feedback_move_card', { org: org.slug, card_id: cardId, column: 'DONE' })
    expect(moved.isError, moved.content[0]?.text).toBeFalsy()
    const [record] = await sql<{ status: string }[]>`SELECT status FROM records_entries WHERE id = ${cardId}`
    expect(record!.status).toBe('done')

    const done = await callMcpTool(token, 'feedback_list_cards', { org: org.slug, project_id: projectId, column: 'done' })
    expect((done.structuredContent?.cards as Array<{ id: string }>).map(c => c.id)).toEqual([cardId])
    const unknown = await callMcpTool(token, 'feedback_list_cards', { org: org.slug, column: 'LATER' })
    expect(unknown.isError).toBe(true)
  })

  it('makes the caller the sender of a card they create, and emails the person who sent a card and marks it DONE', async () => {
    const user = await createFeedbackUser(sql)
    const org = await createFeedbackOrg(sql)
    await addTestMembership(sql, { user_id: user.id, org_id: org.id, roles: ['admin'] })
    const token = await issueMcpBearer(sql, user.id, ['feedback.read', 'feedback.write'])
    const project = await callMcpTool(token, 'feedback_create_project', { org: org.slug, name: 'test-feedback-mcp-message' })
    const projectId = project.structuredContent?.id as string

    const team = await callMcpTool(token, 'feedback_create_card', { org: org.slug, project_id: projectId, title: 'Team work' })
    const [sender] = await sql<{ email: string, user_id: string, from_field: boolean }[]>`
      SELECT s.email, s.user_id, re.data->>'submitter' = s.id::text AS from_field
      FROM feedback_items fi JOIN feedback_submitters s ON s.id = fi.submitter_id JOIN records_entries re ON re.id = fi.record_id
      WHERE fi.record_id = ${team.structuredContent?.id as string}`
    expect(sender).toEqual({ email: user.email, user_id: user.id, from_field: true })

    const item = await submitTestFeedback(sql, projectId, { email: 'test-feedback-mcp-done@example.com' })
    const sent = await callMcpTool(token, 'feedback_message_submitter', { org: org.slug, card_id: item, body: 'The **save** button works again.', mark_done: true })
    expect(sent.isError, sent.content[0]?.text).toBeFalsy()
    expect(sent.structuredContent).toMatchObject({ sent_to: 'test-feedback-mcp-done@example.com', column: 'DONE' })
    const rows = await sql<{ kind: string, body: string }[]>`SELECT kind, body FROM feedback_messages WHERE record_id = ${item}`
    expect(rows).toEqual([{ kind: 'resolution', body: 'The save button works again.' }])
  })

  it('reads a card in full: what was sent, the conversation and the screenshot, without naming the sender', async () => {
    const user = await createFeedbackUser(sql)
    const org = await createFeedbackOrg(sql)
    await addTestMembership(sql, { user_id: user.id, org_id: org.id, roles: ['admin'] })
    const token = await issueMcpBearer(sql, user.id, ['feedback.read', 'feedback.write', 'records.write'])
    const project = await callMcpTool(token, 'feedback_create_project', { org: org.slug, name: 'test-feedback-mcp-read' })
    const projectId = project.structuredContent?.id as string

    const item = await submitTestFeedback(sql, projectId, { type: 'idea', idea: 'test-feedback the new section needs a video', name: 'Pat Sender', email: 'test-feedback-pat@example.com' })
    await sql`
      INSERT INTO records_attachments (record_id, field_key, storage_key, filename, mime, size_bytes, org_id)
      VALUES (${item}, 'feedback:submission', 'test-feedback/read-shot.png', 'read-shot.png', 'image/png', 10, ${org.id})
    `
    const sent = await callMcpTool(token, 'feedback_message_submitter', { org: org.slug, card_id: item, body: 'Which section do you mean?', wait: true })
    expect(sent.isError, sent.content[0]?.text).toBeFalsy()
    await sql`
      INSERT INTO feedback_messages (record_id, direction, author_label, body, via, org_id)
      VALUES (${item}, 'in', 'Pat Sender', 'The pricing section.', 'email', ${org.id})
    `

    const updated = await callMcpTool(token, 'feedback_update_card', { org: org.slug, card_id: item, post_meta_merge: { plan: 'Add a video block to the pricing section.' } })
    expect(updated.isError, updated.content[0]?.text).toBeFalsy()
    const note = await callMcpTool(token, 'records_add_comment', { org: org.slug, type: 'feedback', id: item, body: 'test-feedback internal: check the pricing page' })
    expect(note.isError, note.content[0]?.text).toBeFalsy()

    const card = await callMcpTool(token, 'feedback_get_card', { org: org.slug, card_id: item })
    expect(card.isError, card.content[0]?.text).toBeFalsy()
    const text = card.content[0]!.text
    expect(text).toContain('> test-feedback the new section needs a video')
    expect(text).toContain('> Which section do you mean?')
    expect(text).toMatch(/- \[read-shot\.png\]\(https?:\/\/[^)]+\) \(image\/png\)/)
    expect(text).toContain('**The person who sent it (by email)**')
    expect(text).toContain('## Plan\nAdd a video block to the pricing section.')
    expect(text).toContain('(internal note)')
    expect(text).toContain('> test-feedback internal: check the pricing page')
    expect(text).not.toContain('**Action:**')
    expect(text).not.toMatch(/Pat Sender|test-feedback-pat@example\.com/)
    expect(card.structuredContent).toMatchObject({
      id: item,
      project_id: projectId,
      post_type: 'idea',
      column: 'PENDING',
      plan: 'Add a video block to the pricing section.',
      markdown: text,
      files: [expect.objectContaining({ name: 'read-shot.png', mime: 'image/png' })]
    })
  })

  it('records what was done on a card and reads it back', async () => {
    const user = await createFeedbackUser(sql)
    const org = await createFeedbackOrg(sql)
    await addTestMembership(sql, { user_id: user.id, org_id: org.id, roles: ['admin'] })
    const token = await issueMcpBearer(sql, user.id, ['feedback.read', 'feedback.write'])
    const project = await callMcpTool(token, 'feedback_create_project', { org: org.slug, name: 'test-feedback-mcp-done' })
    const projectId = project.structuredContent?.id as string
    const created = await callMcpTool(token, 'feedback_create_card', { org: org.slug, project_id: projectId, title: 'Fix the footer', column: 'DOING' })
    const cardId = created.structuredContent?.id as string

    const updated = await callMcpTool(token, 'feedback_update_card', { org: org.slug, card_id: cardId, post_meta_merge: { what_was_done: 'Fixed in abc1234, released in web 1.2.0.' } })
    expect(updated.isError, updated.content[0]?.text).toBeFalsy()

    const card = await callMcpTool(token, 'feedback_get_card', { org: org.slug, card_id: cardId })
    expect(card.content[0]!.text).toContain('## What was done\nFixed in abc1234, released in web 1.2.0.')
    expect(card.structuredContent).toMatchObject({ what_was_done: 'Fixed in abc1234, released in web 1.2.0.' })

    const listed = await callMcpTool(token, 'feedback_list_cards', { org: org.slug, project_id: projectId, column: 'DOING' })
    const cards = listed.structuredContent?.cards as Array<{ post_meta: Record<string, unknown> }>
    expect(cards[0]!.post_meta).toMatchObject({ what_was_done: 'Fixed in abc1234, released in web 1.2.0.' })
    const [item] = await sql<{ meta: Record<string, unknown> }[]>`SELECT meta FROM feedback_items WHERE record_id = ${cardId}`
    expect(item!.meta).not.toHaveProperty('what_was_done')
  })
})
