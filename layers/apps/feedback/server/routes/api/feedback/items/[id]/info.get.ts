/**
 * GET /api/feedback/items/:id/info — what the record doesn't hold about a
 * feedback item: what the person wrote (never edited), the page and browser
 * it came from, the images they sent with it, and who sent it, with their page's
 * link, how many open items they have in projects the caller can see, the CRM
 * contacts holding their address that the caller can open, and whether the
 * caller may make one or add the address to one (only when no contact holds it),
 * and the team member who added it.
 */
import { getRouterParam } from 'h3'
import { sql, type SqlBool } from 'kysely'
import { withOrgPermission } from '#tenant/server'
import { listRecordAttachments, resolveTypePermission } from '#records/server'
import { SUBMISSION_FILES_KEY, submitterLink } from '../../../../../utils/feedback-items'
import { requireFeedbackItem } from '../../../../../utils/feedback-item-access'
import { CONTACTS_RECORD_TYPE, contactIdsByEmail, contactsOpenTo, normalizedEmail, visibleContacts } from '../../../../../utils/feedback-contacts'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  return await withOrgPermission(event, { appId: 'feedback' }, 'feedback.read', async (tx, ctx) => {
    await requireFeedbackItem(event, tx, ctx, id)
    const item = await tx
      .selectFrom('feedback_items as fi')
      .innerJoin('records_entries as re', 're.id', 'fi.record_id')
      .leftJoin('feedback_submitters as s', 's.id', 'fi.submitter_id')
      .leftJoin('users as u', 'u.id', 're.created_by')
      .select([
        'fi.submission', 'fi.source', 'fi.submitter_id', 'fi.submitter_name', 'fi.meta', 're.created_at',
        sql<string>`re.data->>'type'`.as('type'),
        sql<string>`re.data->>'project'`.as('project_id'),
        's.name as s_name', 's.email as s_email',
        're.created_by', sql<string>`coalesce(nullif(u.display_name, ''), u.email, '')`.as('creator_name')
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
      let contacts: Array<{ id: string, name: string }> = []
      const contactActions = { create: false, link: false }
      if (item.s_email && await contactsOpenTo(tx, ctx)) {
        const ids = (await contactIdsByEmail(tx, [item.s_email])).get(normalizedEmail(item.s_email)) ?? []
        contacts = await visibleContacts(tx, ctx, ids)
        if (ids.length === 0 && ctx.perms.has('feedback.write')) {
          contactActions.create = await resolveTypePermission(tx, ctx, CONTACTS_RECORD_TYPE, 'create')
          contactActions.link = await resolveTypePermission(tx, ctx, CONTACTS_RECORD_TYPE, 'read')
        }
      }
      submitter = {
        id: item.submitter_id,
        name: item.s_name || item.submitter_name,
        email: item.s_email,
        linkUrl: item.s_email ? await submitterLink(tx, item.submitter_id) : null,
        openCount: open.n,
        itemCount: open.total,
        contacts,
        contactActions
      }
    } else if (item.submitter_name) {
      submitter = { id: null, name: item.submitter_name, email: null, linkUrl: null, openCount: 0, itemCount: 1, contacts: [], contactActions: { create: false, link: false } }
    }

    const files = (await listRecordAttachments(tx, [id], [SUBMISSION_FILES_KEY])).get(id)?.get(SUBMISSION_FILES_KEY) ?? []

    return {
      type: item.type,
      projectId: item.project_id,
      source: item.source,
      createdAt: item.created_at,
      submission: item.submission ?? {},
      images: files.filter(f => f.mime.startsWith('image/')),
      submitter,
      creator: item.created_by ? { id: item.created_by, name: item.creator_name } : null
    }
  })
})
