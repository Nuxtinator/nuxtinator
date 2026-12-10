// A project's inbox: Open (New) / Pending / In progress / Closed tabs and their counts, search and
// type filter, and the unread flag that a submitter's answer raises and
// opening the item clears.
import { describe, it, expect, afterEach } from 'vitest'
import { $fetch } from '@nuxt/test-utils/e2e'
import {
  getHostAdminDb,
  cleanupFeedbackTestData,
  createFeedbackOrgWith,
  withOrgHeader,
  createTestProject,
  submitTestFeedback,
  submitterLinkToken
} from '../helpers'

interface InboxPage {
  items: Array<{ id: string, status: string, type: string, unread: boolean, submitter: { email: string | null } | null, creator: { id: string, name: string } | null }>
  counts: { open: number, pending: number, in_progress: number, closed: number }
}

describe('feedback inbox', () => {
  const sql = getHostAdminDb()

  afterEach(async () => {
    await cleanupFeedbackTestData(sql)
  })

  async function setup() {
    const { org, user, auth } = await createFeedbackOrgWith(sql, ['admin'])
    const h = withOrgHeader(auth, org.slug)
    const project = await createTestProject(sql, { org_id: org.id })
    const a = await submitTestFeedback(sql, project.id, { email: 'test-feedback-alpha@example.com', type: 'bug' })
    const b = await submitTestFeedback(sql, project.id, { email: 'test-feedback-beta@example.com', type: 'idea' })
    const c = await submitTestFeedback(sql, project.id, { email: null, type: 'bug' })
    const inbox = (query: Record<string, string> = {}) =>
      $fetch<InboxPage>(`/api/feedback/projects/${project.id}/items`, { query, ...h })
    return { org, user, auth, h, project, a, b, c, inbox }
  }

  it('lists open items with tab counts, and moves them between tabs by status', async () => {
    const s = await setup()

    const open = await s.inbox()
    expect(open.items.map(i => i.id).sort()).toEqual([s.a, s.b, s.c].sort())
    expect(open.counts).toEqual({ open: 3, pending: 0, in_progress: 0, closed: 0 })

    await $fetch(`/api/records/entries/feedback/${s.c}`, { method: 'PATCH', body: { fields: { status: 'done' } }, ...s.h })
    await $fetch(`/api/feedback/items/${s.a}/messages`, { method: 'POST', body: { body: 'Which browser?', wait: true }, ...s.h })

    const pending = await s.inbox({ tab: 'pending' })
    expect(pending.items.map(i => i.id)).toEqual([s.a])
    const closed = await s.inbox({ tab: 'closed' })
    expect(closed.items.map(i => i.id)).toEqual([s.c])
    expect(closed.counts).toEqual({ open: 1, pending: 1, in_progress: 0, closed: 1 })
    expect((await s.inbox()).items.map(i => i.id)).toEqual([s.b])
  })

  it('makes the team member who adds an item its sender and creator, and gives what was sent no creator', async () => {
    const s = await setup()
    const { id } = await $fetch<{ id: string }>('/api/feedback/items', { method: 'POST', body: { projectId: s.project.id, title: 'Team task', type: 'idea', details: 'Sort by due date' }, ...s.h })
    const info = await $fetch<{ submission: Record<string, string> }>(`/api/feedback/items/${id}/info`, s.h)
    expect(info.submission).toEqual({ suggested_fix: 'Sort by due date' })

    const items = (await s.inbox()).items
    expect(items.find(i => i.id === id)).toMatchObject({ submitter: { email: s.user.email }, creator: { id: s.user.id, name: s.user.display_name } })
    expect(items.find(i => i.id === s.a)?.creator).toBeNull()
    expect((await s.inbox({ q: s.user.display_name })).items.map(i => i.id)).toContain(id)
  })

  it('moves an item out of Open into In progress once it leaves New', async () => {
    const s = await setup()

    await $fetch(`/api/records/entries/feedback/${s.a}`, { method: 'PATCH', body: { fields: { status: 'todo' } }, ...s.h })
    await $fetch(`/api/records/entries/feedback/${s.b}`, { method: 'PATCH', body: { fields: { status: 'discuss' } }, ...s.h })

    const open = await s.inbox()
    expect(open.items.map(i => i.id)).toEqual([s.c])
    expect(open.counts).toEqual({ open: 1, pending: 0, in_progress: 2, closed: 0 })
    const inProgress = await s.inbox({ tab: 'in_progress' })
    expect(inProgress.items.map(i => i.id).sort()).toEqual([s.a, s.b].sort())
  })

  it('searches by the submitter\'s email and filters by type', async () => {
    const s = await setup()

    const byEmail = await s.inbox({ q: 'alpha@example' })
    expect(byEmail.items.map(i => i.id)).toEqual([s.a])

    const ideas = await s.inbox({ type: 'idea' })
    expect(ideas.items.map(i => i.id)).toEqual([s.b])
  })

  it('marks an item unread when its submitter answers, until someone opens it', async () => {
    const s = await setup()
    // Waiting on them moves it to Pending; their answer brings it back to Open.
    const unread = async () => {
      const [open, pending] = await Promise.all([s.inbox(), s.inbox({ tab: 'pending' })])
      return [...open.items, ...pending.items].find(i => i.id === s.a)!.unread
    }

    // A new submission is unread until opened.
    expect(await unread()).toBe(true)
    await $fetch(`/api/feedback/items/${s.a}/read`, { method: 'POST', ...s.h })
    expect(await unread()).toBe(false)

    await $fetch(`/api/feedback/items/${s.a}/messages`, { method: 'POST', body: { body: 'Can you try again?', wait: true }, ...s.h })
    expect(await unread()).toBe(false)

    const { token } = await submitterLinkToken(s.auth, s.org.slug, s.a)
    await $fetch(`/api/feedback/public/${token}/items/${s.a}/messages`, { method: 'POST', body: { body: 'Tried again, same thing.' } })
    expect(await unread()).toBe(true)

    await $fetch(`/api/feedback/items/${s.a}/read`, { method: 'POST', ...s.h })
    expect(await unread()).toBe(false)
  })
})
