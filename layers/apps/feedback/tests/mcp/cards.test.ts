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
  callMcpTool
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
})
