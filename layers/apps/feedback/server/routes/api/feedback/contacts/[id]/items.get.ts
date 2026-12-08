/**
 * GET /api/feedback/contacts/:id/items — the feedback sent from any of a CRM
 * contact's email addresses, newest first, limited to items the caller can see
 * (their projects' teams included). For the Feedback panel on a contact's
 * page; 404 when the caller can't use contacts or open this one.
 */
import { getRouterParam } from 'h3'
import { sql, type SqlBool } from 'kysely'
import { withOrgPermission } from '#tenant/server'
import { assertRecordVisible, visibleRecordIds } from '#records/server'
import { CONTACTS_RECORD_TYPE, contactEmails, contactsOpenTo } from '../../../../../utils/feedback-contacts'
import { getFeedbackTeamScope } from '../../../../../utils/project-teams'
import { teamVisible } from '#core/server/utils/team-access'
import { FEEDBACK_RECORD_TYPE } from '../../../../../../app/utils/manifests/feedback'

const LIMIT = 100

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  return await withOrgPermission(event, { appId: 'feedback' }, 'feedback.read', async (tx, ctx) => {
    if (!(await contactsOpenTo(tx, ctx))) throw createError({ statusCode: 404, statusMessage: 'Contacts aren\'t available here.' })
    await assertRecordVisible(tx, ctx, CONTACTS_RECORD_TYPE, id)
    const emails = await contactEmails(tx, id)
    if (emails.length === 0) return { items: [] }

    const scope = await getFeedbackTeamScope(event, tx, ctx)
    const rows = await tx
      .selectFrom('feedback_items as fi')
      .innerJoin('feedback_submitters as s', 's.id', 'fi.submitter_id')
      .innerJoin('records_entries as re', 're.id', 'fi.record_id')
      .innerJoin('projects', join => join.on(sql<boolean>`projects.id::text = re.data->>'project'`))
      .select([
        're.id', 're.name', 're.status', 're.created_at', 're.closed_at',
        sql<string | null>`re.data->>'type'`.as('type'),
        'projects.id as project_id', 'projects.name as project_name'
      ])
      .where('re.record_type', '=', FEEDBACK_RECORD_TYPE)
      .where(sql<SqlBool>`lower(s.email) in (${sql.join(emails)})`)
      .where(teamVisible(scope, 'projects'))
      .orderBy('re.created_at', 'desc')
      .limit(LIMIT)
      .execute()
    const visible = await visibleRecordIds(tx, ctx, rows.map(r => r.id))
    return {
      items: rows.filter(r => visible.has(r.id)).map(r => ({
        id: r.id,
        name: r.name,
        status: r.status,
        type: r.type,
        projectId: r.project_id,
        projectName: r.project_name,
        createdAt: r.created_at,
        closedAt: r.closed_at
      }))
    }
  })
})
