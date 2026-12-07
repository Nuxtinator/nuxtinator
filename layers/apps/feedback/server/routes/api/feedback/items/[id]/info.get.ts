/**
 * GET /api/feedback/items/:id/info — what the record doesn't hold about a
 * feedback item: what the person wrote (never edited), the page and browser
 * it came from, the images they sent with it, and who sent it, with their page's
 * link and how many open items they have in projects the caller can see.
 */
import { getRouterParam } from 'h3'
import { sql, type SqlBool } from 'kysely'
import { withOrgPermission } from '#tenant/server'
import { listRecordAttachments } from '#records/server'
import { SUBMISSION_FILES_KEY, submitterLink } from '../../../../../utils/feedback-items'
import { requireFeedbackItem } from '../../../../../utils/feedback-item-access'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  return await withOrgPermission(event, { appId: 'feedback' }, 'feedback.read', async (tx, ctx) => {
    await requireFeedbackItem(event, tx, ctx, id)
    const item = await tx
      .selectFrom('feedback_items as fi')
      .innerJoin('records_entries as re', 're.id', 'fi.record_id')
      .leftJoin('feedback_submitters as s', 's.id', 'fi.submitter_id')
      .select([
        'fi.submission', 'fi.source', 'fi.submitter_id', 'fi.submitter_name', 'fi.meta', 're.created_at',
        sql<string>`re.data->>'type'`.as('type'),
        sql<string>`re.data->>'project'`.as('project_id'),
        's.name as s_name', 's.email as s_email'
      ])
      .where('fi.record_id', '=', id)
      .executeTakeFirstOrThrow()

    let submitter = null
    if (item.submitter_id) {
      const open = await tx
        .selectFrom('feedback_items as fi')
        .innerJoin('records_entries as re', 're.id', 'fi.record_id')
        .innerJoin('projects as p', join => join.on(sql<boolean>`p.id::text = re.data->>'project'`))
        .select([
          sql<number>`(count(*) filter (where re.closed_at is null))::int`.as('n'),
          sql<number>`count(*)::int`.as('total')
        ])
        .where('fi.submitter_id', '=', item.submitter_id)
        .where(sql<SqlBool>`(
          p.visibility is distinct from 'teams'
          or exists (select 1 from feedback_project_teams tt join group_members gm on gm.group_id = tt.group_id
                     where tt.container_id = p.id and gm.user_id = ${ctx.userId}::uuid)
        )`)
        .executeTakeFirstOrThrow()
      submitter = {
        id: item.submitter_id,
        name: item.s_name || item.submitter_name,
        email: item.s_email,
        linkUrl: item.s_email ? await submitterLink(tx, item.submitter_id) : null,
        openCount: open.n,
        itemCount: open.total
      }
    } else if (item.submitter_name) {
      submitter = { id: null, name: item.submitter_name, email: null, linkUrl: null, openCount: 0, itemCount: 1 }
    }

    const files = (await listRecordAttachments(tx, [id], [SUBMISSION_FILES_KEY])).get(id)?.get(SUBMISSION_FILES_KEY) ?? []

    return {
      type: item.type,
      projectId: item.project_id,
      source: item.source,
      createdAt: item.created_at,
      submission: item.submission ?? {},
      images: files.filter(f => f.mime.startsWith('image/')),
      submitter
    }
  })
})
