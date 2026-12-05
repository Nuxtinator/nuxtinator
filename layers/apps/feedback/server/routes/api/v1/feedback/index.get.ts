/**
 * GET /api/v1/feedback?project_id=X — the feedback the calling user sent to
 * the given project, with the team's messages to them and a link to their
 * own feedback page.
 *
 * No org-membership check — a submitter can always see their own submissions
 * regardless of whether they're a member of the receiving org.
 */
import { getQuery } from 'h3'
import { sql } from 'kysely'
import { requireWidgetAuthUser } from '../../../../utils/widget-auth'
import { withProjectOrgContext } from '#tenant/server'
import { generateSignedUrl } from '#core/server/utils/storage'
import { SUBMISSION_FILES_KEY, submitterLink } from '../../../../utils/feedback-items'

// The widget's status vocabulary, from the item's status.
const STATUS: Record<string, string> = {
  new: 'new',
  pending: 'waiting',
  discuss: 'discussing',
  todo: 'planned',
  doing: 'in_progress',
  done: 'accepted',
  archive: 'closed'
}

export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const projectId = typeof query.project_id === 'string' ? query.project_id : ''

  if (!projectId) {
    throw createError({ statusCode: 400, statusMessage: 'project_id required' })
  }
  const authUser = requireWidgetAuthUser(event, projectId)

  return await withProjectOrgContext(event, projectId, async (tx) => {
    const email = authUser.email?.trim().toLowerCase() ?? ''
    const submitters = await tx
      .selectFrom('feedback_submitters')
      .select('id')
      .where(eb => eb.or([
        eb('user_id', '=', authUser.userId),
        ...(email ? [eb(sql`lower(email)`, '=', email)] : [])
      ]))
      .execute()
    const submitterIds = submitters.map(s => s.id)
    if (submitterIds.length === 0) return []

    const rows = await tx
      .selectFrom('feedback_items as fi')
      .innerJoin('records_entries as re', 're.id', 'fi.record_id')
      .select(['fi.record_id', 'fi.submitter_id', 'fi.submission', 're.status', 're.data', 're.created_at', 're.updated_at'])
      .where('fi.submitter_id', 'in', submitterIds)
      .where(sql`re.data->>'project'`, '=', projectId)
      .orderBy('re.created_at', 'desc')
      .limit(100)
      .execute()

    const ids = rows.map(r => r.record_id)
    const files = ids.length > 0
      ? await tx
          .selectFrom('records_attachments')
          .select(['id', 'record_id', 'storage_key', 'filename', 'mime', 'size_bytes'])
          .where('record_id', 'in', ids)
          .where('field_key', '=', SUBMISSION_FILES_KEY)
          .orderBy('sort_order', 'asc')
          .execute()
      : []
    const messages = ids.length > 0
      ? await tx
          .selectFrom('feedback_messages as m')
          .leftJoin('users as u', 'u.id', 'm.author_user_id')
          .select(['m.id', 'm.record_id', 'm.direction', 'm.author_label', 'm.body', 'm.created_at', 'u.display_name'])
          .where('m.record_id', 'in', ids)
          .orderBy('m.created_at', 'asc')
          .execute()
      : []

    const linkUrl = await submitterLink(tx, submitterIds[0]!)

    return await Promise.all(rows.map(async (r) => {
      const data = r.data as Record<string, unknown>
      const submission = r.submission ?? {}
      return {
        id: r.record_id,
        project_id: projectId,
        status: STATUS[r.status ?? 'new'] ?? 'new',
        created_at: r.created_at,
        updated_at: r.updated_at,
        feedback_sub_type: data.type === 'idea' ? 'idea' : 'bug',
        problem_description: submission.problem_description ?? '',
        suggested_fix: submission.suggested_fix ?? '',
        page_url: submission.page_url ?? '',
        page_path: submission.page_path ?? '',
        link_url: linkUrl,
        messages: messages.filter(m => m.record_id === r.record_id).map(m => ({
          id: m.id,
          from_team: m.direction === 'out',
          author: m.direction === 'out' ? (m.display_name || m.author_label || 'The team') : 'You',
          body: m.body,
          created_at: m.created_at
        })),
        attachments: await Promise.all(files.filter(f => f.record_id === r.record_id).map(async f => ({
          id: f.id,
          kind: f.mime.startsWith('image/') ? 'screenshot' : 'attachment',
          filename: f.filename,
          mime_type: f.mime,
          size_bytes: Number(f.size_bytes),
          url: await generateSignedUrl(f.storage_key)
        })))
      }
    }))
  })
})
