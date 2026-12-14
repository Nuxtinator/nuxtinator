// Public widget endpoints under /api/v1/feedback*. These accept cross-origin
// requests, look up the project's org via BYPASSRLS, and run in that
// project's tenant context. Anonymous + authenticated submissions both work.
import { describe, it, expect, afterEach } from 'vitest'
import { $fetch } from '@nuxt/test-utils/e2e'
import { randomUUID } from 'node:crypto'
import {
  getHostAdminDb,
  cleanupFeedbackTestData,
  createFeedbackOrgWith,
  createFeedbackUser,
  getAuthHeaders,
  generateScopedTestToken,
  createTestProject
} from '../helpers'

describe('public widget endpoints', () => {
  const sql = getHostAdminDb()

  // The item a submission made: its record, its feedback row and its submitter.
  async function item(id: string) {
    const [row] = await sql<{
      org_id: string
      record_type: string
      status: string
      data: Record<string, any>
      created_by: string | null
      submitter_name: string
      submission: Record<string, any>
      source: string
      email: string | null
      user_id: string | null
    }[]>`
      SELECT re.org_id, re.record_type, re.status, re.data, re.created_by,
             fi.submitter_name, fi.submission, fi.source, s.email, s.user_id
      FROM records_entries re
      JOIN feedback_items fi ON fi.record_id = re.id
      LEFT JOIN feedback_submitters s ON s.id = fi.submitter_id
      WHERE re.id = ${id}
    `
    return row!
  }

  afterEach(async () => {
    await cleanupFeedbackTestData(sql)
  })

  it('GET /api/v1/project/:id: returns {id, name} for a real project (no auth required)', async () => {
    const { org } = await createFeedbackOrgWith(sql, ['admin'])
    const project = await createTestProject(sql, { org_id: org.id, name: 'test-feedback-pub' })

    const res = await $fetch<{ id: string, name: string }>(`/api/v1/project/${project.id}`)
    expect(res.id).toBe(project.id)
    expect(res.name).toBe('test-feedback-pub')
  })

  it('GET /api/v1/project/:id: widget_mode is standard unless the project was switched to testing', async () => {
    const { org } = await createFeedbackOrgWith(sql, ['admin'])
    const project = await createTestProject(sql, { org_id: org.id })

    const before = await $fetch<{ widget_mode: string }>(`/api/v1/project/${project.id}`)
    expect(before.widget_mode).toBe('standard')

    await sql`UPDATE projects SET post_meta = post_meta || '{"widget_mode":"testing"}'::jsonb WHERE id = ${project.id}`
    const testing = await $fetch<{ widget_mode: string }>(`/api/v1/project/${project.id}`)
    expect(testing.widget_mode).toBe('testing')

    await sql`UPDATE projects SET post_meta = post_meta || '{"widget_mode":"loud"}'::jsonb WHERE id = ${project.id}`
    const unknown = await $fetch<{ widget_mode: string }>(`/api/v1/project/${project.id}`)
    expect(unknown.widget_mode).toBe('standard')
  })

  it('GET /api/v1/project/:id: 404 for non-existent UUID', async () => {
    const err = await $fetch(`/api/v1/project/${randomUUID()}`).catch(e => e)
    expect(err.statusCode).toBe(404)
  })

  it('GET /api/v1/project/:id: 404 for malformed (non-UUID) id', async () => {
    const err = await $fetch('/api/v1/project/not-a-uuid').catch(e => e)
    expect(err.statusCode).toBe(404)
  })

  it('POST /api/v1/feedback: anonymous submitter creates a New item in the project\'s org context', async () => {
    const { org } = await createFeedbackOrgWith(sql, ['admin'])
    const project = await createTestProject(sql, { org_id: org.id })

    const res = await $fetch<{ id: string, status: string, project_id: string }>('/api/v1/feedback', {
      method: 'POST',
      body: {
        project_id: project.id,
        problem_description: 'button is too small',
        suggested_fix: 'make it bigger',
        submitter_name: 'Anonymous Tester',
        feedback_sub_type: 'bug'
      }
    })
    expect(res.id).toBeDefined()
    expect(res.status).toBe('new')
    expect(res.project_id).toBe(project.id)

    const row = await item(res.id)
    expect(row).toMatchObject({
      org_id: org.id,
      record_type: 'feedback',
      status: 'new',
      created_by: null,
      submitter_name: 'Anonymous Tester',
      source: 'widget',
      email: null,
      user_id: null
    })
    expect(row.data).toMatchObject({ type: 'bug', project: project.id })
    expect(row.submission).toMatchObject({ problem_description: 'button is too small', suggested_fix: 'make it bigger' })
  })

  it('POST /api/v1/feedback: stores an anonymous submitter\'s email when given, and rejects a malformed one', async () => {
    const { org } = await createFeedbackOrgWith(sql, ['admin'])
    const project = await createTestProject(sql, { org_id: org.id })

    const res = await $fetch<{ id: string }>('/api/v1/feedback', {
      method: 'POST',
      body: { project_id: project.id, problem_description: 'pd', submitter_name: 'Anon', submitter_email: '  anon@example.com ' }
    })
    expect(await item(res.id)).toMatchObject({ email: 'anon@example.com', user_id: null })

    const bad = await $fetch('/api/v1/feedback', {
      method: 'POST',
      body: { project_id: project.id, problem_description: 'pd', submitter_name: 'Anon', submitter_email: 'not-an-email' }
    }).catch(e => e)
    expect(bad.statusCode).toBe(400)
  })

  it('POST /api/v1/feedback: answers 400 to a reply address mail can\'t be sent to, and files nothing', async () => {
    const { org } = await createFeedbackOrgWith(sql, ['admin'])
    const project = await createTestProject(sql, { org_id: org.id })

    for (const submitter_email of ['anon@example.com,evil.example', '<anon@example.com>', 'anon(x)@example.com']) {
      const err = await $fetch('/api/v1/feedback', {
        method: 'POST',
        body: { project_id: project.id, problem_description: 'pd', submitter_name: 'Anon', submitter_email }
      }).catch(e => e)
      expect(err.statusCode, submitter_email).toBe(400)
    }
    expect(await sql`SELECT 1 FROM records_entries WHERE org_id = ${org.id} AND record_type = 'feedback'`).toHaveLength(0)
  })

  it('POST /api/v1/feedback: stores page_url only when it is an http(s) URL', async () => {
    const { org } = await createFeedbackOrgWith(sql, ['admin'])
    const project = await createTestProject(sql, { org_id: org.id })
    const cases: Array<[string, string]> = [
      ['https://example.com/page?x=1', 'https://example.com/page?x=1'],
      ['javascript:alert(document.cookie)', ''],
      ['JaVaScRiPt:alert(1)', ''],
      ['data:text/html,<script>alert(1)</script>', ''],
      ['/relative/path', '']
    ]
    for (const [sent, stored] of cases) {
      const res = await $fetch<{ id: string }>('/api/v1/feedback', {
        method: 'POST',
        body: { project_id: project.id, problem_description: 'pd', submitter_name: 'Anon', page_url: sent }
      })
      expect((await item(res.id)).submission.page_url, sent).toBe(stored)
    }
  })

  it('POST /api/v1/feedback: authenticated submitter tags the item with their user id', async () => {
    const { org } = await createFeedbackOrgWith(sql, ['admin'])
    const project = await createTestProject(sql, { org_id: org.id })
    // The submitter is NOT a member of the org (widget audience is public).
    const submitter = await createFeedbackUser(sql, { display_name: 'External Submitter' })
    const auth = getAuthHeaders(submitter)

    const res = await $fetch<{ id: string }>('/api/v1/feedback', {
      method: 'POST',
      body: {
        project_id: project.id,
        problem_description: 'pd',
        suggested_fix: 'sf'
      },
      ...auth
    })

    expect(await item(res.id)).toMatchObject({ user_id: submitter.id, email: submitter.email.toLowerCase() })
  })

  async function outboxCount(orgId: string): Promise<number> {
    const [row] = await sql<{ n: number }[]>`SELECT count(*)::int AS n FROM mail_outbox WHERE org_id = ${orgId}`
    return row!.n
  }

  it('POST /api/v1/feedback: a signed-in submitter who can see the project on the board gets no confirmation email', async () => {
    const { org, auth } = await createFeedbackOrgWith(sql, ['member'])
    const project = await createTestProject(sql, { org_id: org.id })

    await $fetch('/api/v1/feedback', { method: 'POST', body: { project_id: project.id, problem_description: 'pd' }, ...auth })

    expect(await outboxCount(org.id)).toBe(0)
  })

  it('POST /api/v1/feedback: a signed-in submitter outside the org gets the confirmation email', async () => {
    const { org } = await createFeedbackOrgWith(sql, ['admin'])
    const project = await createTestProject(sql, { org_id: org.id })
    const submitter = await createFeedbackUser(sql, { display_name: 'External Submitter' })

    await $fetch('/api/v1/feedback', { method: 'POST', body: { project_id: project.id, problem_description: 'pd' }, ...getAuthHeaders(submitter) })

    expect(await outboxCount(org.id)).toBe(1)
  })

  it('POST /api/v1/feedback: a signed-in submitter\'s item keeps their account email, whatever the body says', async () => {
    const { org } = await createFeedbackOrgWith(sql, ['admin'])
    const project = await createTestProject(sql, { org_id: org.id })
    const submitter = await createFeedbackUser(sql, { display_name: 'External Submitter' })

    const res = await $fetch<{ id: string }>('/api/v1/feedback', {
      method: 'POST',
      body: { project_id: project.id, problem_description: 'pd', submitter_email: 'someone-else@example.com' },
      ...getAuthHeaders(submitter)
    })
    expect((await item(res.id)).email).toBe(submitter.email.toLowerCase())
  })

  it('POST /api/v1/feedback: 400 missing project_id / type primary field / submitter_name (anon)', async () => {
    const { org } = await createFeedbackOrgWith(sql, ['admin'])
    const project = await createTestProject(sql, { org_id: org.id })

    const noProj = await $fetch('/api/v1/feedback', {
      method: 'POST',
      body: { problem_description: 'y', suggested_fix: 'z', submitter_name: 'n' }
    }).catch(e => e)
    expect(noProj.statusCode).toBe(400)

    // A bug requires its problem statement.
    const noProblem = await $fetch('/api/v1/feedback', {
      method: 'POST',
      body: { project_id: project.id, feedback_sub_type: 'bug', suggested_fix: 'z', submitter_name: 'n' }
    }).catch(e => e)
    expect(noProblem.statusCode).toBe(400)

    // An idea requires the idea itself.
    const noIdea = await $fetch('/api/v1/feedback', {
      method: 'POST',
      body: { project_id: project.id, feedback_sub_type: 'idea', problem_description: 'y', submitter_name: 'n' }
    }).catch(e => e)
    expect(noIdea.statusCode).toBe(400)

    // Anonymous needs submitter_name.
    const noName = await $fetch('/api/v1/feedback', {
      method: 'POST',
      body: { project_id: project.id, problem_description: 'y', suggested_fix: 'z' }
    }).catch(e => e)
    expect(noName.statusCode).toBe(400)
  })

  it('POST /api/v1/feedback: 404 for non-existent project_id', async () => {
    const err = await $fetch('/api/v1/feedback', {
      method: 'POST',
      body: {
        project_id: randomUUID(),
        problem_description: 'y',
        suggested_fix: 'z',
        submitter_name: 'a'
      }
    }).catch(e => e)
    expect(err.statusCode).toBe(404)
  })

  it('POST /api/v1/feedback: malformed (non-UUID) project_id → 404', async () => {
    const err = await $fetch('/api/v1/feedback', {
      method: 'POST',
      body: {
        project_id: 'not-a-uuid',
        problem_description: 'y',
        suggested_fix: 'z',
        submitter_name: 'a'
      }
    }).catch(e => e)
    expect(err.statusCode).toBe(404)
  })

  it('GET /api/v1/feedback?project_id=X: returns only the calling user\'s submissions, with the team\'s messages and their page link', async () => {
    const { org, auth: adminAuth } = await createFeedbackOrgWith(sql, ['admin'])
    const project = await createTestProject(sql, { org_id: org.id })
    const submitter = await createFeedbackUser(sql)
    const other = await createFeedbackUser(sql)

    const submit = (who: typeof submitter, problem: string) => $fetch<{ id: string }>('/api/v1/feedback', {
      method: 'POST',
      body: { project_id: project.id, problem_description: problem },
      ...getAuthHeaders(who)
    })
    const a = await submit(submitter, 'a')
    await submit(submitter, 'b')
    await submit(other, 'c')

    await $fetch(`/api/feedback/items/${a.id}/messages`, {
      method: 'POST',
      body: { body: 'Thanks, looking at it', wait: true },
      headers: { cookie: adminAuth.headers.cookie, 'x-active-org': org.slug }
    })

    const res = await $fetch<Array<{ id: string, status: string, problem_description: string, link_url: string, messages: Array<{ from_team: boolean, body: string }> }>>(
      '/api/v1/feedback',
      { query: { project_id: project.id }, ...getAuthHeaders(submitter) }
    )
    expect(res.map(r => r.problem_description).sort()).toEqual(['a', 'b'])
    const first = res.find(r => r.id === a.id)!
    expect(first.status).toBe('waiting')
    expect(first.messages).toEqual([expect.objectContaining({ from_team: true, body: 'Thanks, looking at it' })])
    expect(first.link_url).toMatch(/\/feedback\/updates\/[A-Za-z0-9_-]{43}$/)
  })

  it('GET /api/v1/feedback: 401 unauthenticated', async () => {
    const { org } = await createFeedbackOrgWith(sql, ['admin'])
    const project = await createTestProject(sql, { org_id: org.id })
    const err = await $fetch('/api/v1/feedback', { query: { project_id: project.id } }).catch(e => e)
    expect(err.statusCode).toBe(401)
  })

  it('GET /api/v1/feedback: 400 missing project_id', async () => {
    const submitter = await createFeedbackUser(sql)
    const auth = getAuthHeaders(submitter)
    const err = await $fetch('/api/v1/feedback', { ...auth }).catch(e => e)
    expect(err.statusCode).toBe(400)
  })

  it('POST /api/v1/feedback: accepts Bearer token auth (cross-origin widget flow)', async () => {
    // The widget stores the JWT in localStorage and sends `Authorization: Bearer <jwt>`.
    // The cookie helper uses `Cookie: auth-token=<jwt>` instead; we verify the
    // Bearer code path here.
    const { org } = await createFeedbackOrgWith(sql, ['admin'])
    const project = await createTestProject(sql, { org_id: org.id })
    const submitter = await createFeedbackUser(sql)
    // The widget Bearer path verifies a feedback-scoped token (signScopedToken),
    // not a full session cookie — mint one carrying the matching scope.
    const token = generateScopedTestToken(submitter, 'feedback', { project_id: project.id })

    const res = await $fetch<{ id: string }>('/api/v1/feedback', {
      method: 'POST',
      body: {
        project_id: project.id,
        problem_description: 'pd',
        suggested_fix: 'sf'
      },
      headers: { Authorization: `Bearer ${token}` }
    })
    expect(res.id).toBeDefined()

    expect((await item(res.id)).user_id).toBe(submitter.id)
  })
})
