/**
 * GET /api/feedback/projects/:id/items — one project's inbox.
 *
 * Query: `tab` open (default: New items) | pending | in_progress (every other
 * status still open: Discuss, Todo, Doing) | closed;
 * `q` searches the title, what the person wrote, and their name or email;
 * `type` a type key; `assignee` 'me' | 'none' | a user id. Rows come newest
 * activity first (closed: most recently closed first), with whether the
 * person wrote since the caller last opened the item, the latest message,
 * and the counts for each tab.
 */
import { getQuery, getRouterParam } from 'h3'
import { sql, type SqlBool } from 'kysely'
import { z } from 'zod'
import { withOrgPermission } from '#tenant/server'
import { requireRecordType, visibleRecordIds } from '#records/server'
import { FEEDBACK_RECORD_TYPE } from '../../../../../../app/utils/manifests/feedback'
import { assertFeedbackProjectVisible } from '../../../../../utils/feedback-access'

const Query = z.object({
  tab: z.enum(['open', 'pending', 'in_progress', 'closed']).default('open'),
  q: z.string().trim().max(200).optional(),
  type: z.string().regex(/^[a-z0-9_-]{1,40}$/).optional(),
  assignee: z.union([z.literal('me'), z.literal('none'), z.string().uuid()]).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(100),
  offset: z.coerce.number().int().min(0).default(0)
})

function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, '\\$&')
}

export default defineEventHandler(async (event) => {
  const projectId = getRouterParam(event, 'id')!
  const parsed = Query.safeParse(getQuery(event))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: 'Invalid query' })
  const query = parsed.data

  return await withOrgPermission(event, { appId: 'feedback' }, 'feedback.read', async (tx, ctx) => {
    await requireRecordType(tx, FEEDBACK_RECORD_TYPE, ctx)
    await assertFeedbackProjectVisible(event, tx, ctx, projectId)

    const inProject = sql<SqlBool>`re.record_type = ${FEEDBACK_RECORD_TYPE} and re.data->>'project' = ${projectId}`
    // Open holds only New items; once someone moves one on (Discuss, Todo,
    // Doing, or any other status that isn't Pending or closed) it shows under
    // In progress instead.
    const isNew = sql<SqlBool>`coalesce(re.status, 'new') = 'new'`
    const inProgress = sql<SqlBool>`coalesce(re.status, 'new') not in ('new', 'pending')`
    const assigneeId = query.assignee === 'me' ? ctx.userId : query.assignee
    const like = query.q ? `%${escapeLike(query.q)}%` : null

    const rows = await tx
      .selectFrom('records_entries as re')
      .leftJoin('feedback_items as fi', 'fi.record_id', 're.id')
      .leftJoin('feedback_submitters as s', 's.id', 'fi.submitter_id')
      .leftJoin('users as cu', 'cu.id', 're.created_by')
      .leftJoin('feedback_reads as fr', join => join.onRef('fr.record_id', '=', 're.id').on('fr.user_id', '=', ctx.userId))
      .select([
        're.id', 're.name', 're.status', 're.created_at', 're.closed_at',
        sql<string>`re.data->>'type'`.as('type'),
        'fi.submitter_id', 'fi.submitter_name', 'fi.source',
        sql<Date>`coalesce(fi.last_activity_at, re.updated_at)`.as('last_activity_at'),
        's.name as s_name', 's.email as s_email',
        're.created_by', sql<string>`coalesce(nullif(cu.display_name, ''), cu.email, '')`.as('creator_name'),
        sql<boolean>`coalesce(fi.last_inbound_at > coalesce(fr.read_at, '-infinity'::timestamptz), false)`.as('unread'),
        sql<number>`(select count(*)::int from feedback_messages m where m.record_id = re.id)`.as('message_count'),
        sql<boolean>`exists (select 1 from feedback_drafts d where d.record_id = re.id)`.as('has_draft'),
        sql<{ direction: 'in' | 'out', body: string, author: string } | null>`(
          select json_build_object('direction', m.direction, 'body', left(m.body, 200), 'author', coalesce(nullif(m.author_label, ''), u.display_name, u.email, ''))
          from feedback_messages m left join users u on u.id = m.author_user_id
          where m.record_id = re.id order by m.created_at desc limit 1
        )`.as('last_message'),
        sql<string>`left(coalesce(nullif(fi.submission->>'problem_description', ''), fi.submission->>'suggested_fix', ''), 200)`.as('excerpt'),
        sql<string[]>`coalesce((select array_agg(ur.user_id::text) from records_user_refs ur where ur.record_id = re.id and ur.field_key = 'assignee'), '{}')`.as('assignee_ids')
      ])
      .where(inProject)
      .$if(query.tab === 'open', qb => qb.where('re.closed_at', 'is', null).where(isNew))
      .$if(query.tab === 'pending', qb => qb.where('re.closed_at', 'is', null).where('re.status', '=', 'pending'))
      .$if(query.tab === 'in_progress', qb => qb.where('re.closed_at', 'is', null).where(inProgress))
      .$if(query.tab === 'closed', qb => qb.where('re.closed_at', 'is not', null))
      .$if(!!query.type, qb => qb.where(sql<SqlBool>`re.data->>'type' = ${query.type!}`))
      .$if(query.assignee === 'none', qb => qb.where(sql<SqlBool>`not exists (select 1 from records_user_refs ur where ur.record_id = re.id and ur.field_key = 'assignee')`))
      .$if(!!assigneeId && query.assignee !== 'none', qb => qb.where(sql<SqlBool>`exists (select 1 from records_user_refs ur where ur.record_id = re.id and ur.field_key = 'assignee' and ur.user_id = ${assigneeId!}::uuid)`))
      .$if(!!like, qb => qb.where(sql<SqlBool>`(
        re.name ilike ${like} or s.name ilike ${like} or s.email ilike ${like} or fi.submitter_name ilike ${like}
        or cu.display_name ilike ${like}
        or fi.submission->>'problem_description' ilike ${like} or fi.submission->>'suggested_fix' ilike ${like}
      )`))
      .$if(query.tab === 'closed', qb => qb.orderBy('re.closed_at', 'desc'))
      .orderBy(sql`coalesce(fi.last_activity_at, re.updated_at)`, 'desc')
      .orderBy('re.id')
      .limit(query.limit + 1)
      .offset(query.offset)
      .execute()

    const visible = await visibleRecordIds(tx, ctx, rows.map(r => r.id))
    const page = rows.filter(r => visible.has(r.id))
    const hasMore = page.length > query.limit

    const counts = await tx
      .selectFrom('records_entries as re')
      .select([
        sql<number>`count(*) filter (where re.closed_at is null and ${isNew})::int`.as('open'),
        sql<number>`count(*) filter (where re.status = 'pending' and re.closed_at is null)::int`.as('pending'),
        sql<number>`count(*) filter (where re.closed_at is null and ${inProgress})::int`.as('in_progress'),
        sql<number>`count(*) filter (where re.closed_at is not null)::int`.as('closed')
      ])
      .where(inProject)
      .executeTakeFirstOrThrow()

    return {
      items: page.slice(0, query.limit).map(r => ({
        id: r.id,
        title: r.name,
        status: r.status,
        type: r.type,
        createdAt: r.created_at,
        closedAt: r.closed_at,
        lastActivityAt: r.last_activity_at,
        unread: r.unread,
        messageCount: r.message_count,
        hasDraft: r.has_draft,
        lastMessage: r.last_message,
        excerpt: r.excerpt,
        assigneeIds: r.assignee_ids,
        source: r.source ?? 'team',
        submitter: r.submitter_id || r.submitter_name
          ? { id: r.submitter_id, name: r.s_name || r.submitter_name || '', email: r.s_email }
          : null,
        creator: r.created_by ? { id: r.created_by, name: r.creator_name } : null
      })),
      hasMore,
      counts
    }
  })
})
