/**
 * POST /api/feedback/submitters/:id/link — gives the person a new private
 * link; the old one stops working. For a link that reached the wrong person.
 * Returns the new link.
 */
import { getRouterParam } from 'h3'
import { sql, type SqlBool } from 'kysely'
import { withOrgPermission } from '#tenant/server'
import { logUpdate } from '#core/server/utils/activity-logger'
import { rotateSubmitterLink } from '../../../../../utils/feedback-items'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)) {
    throw createError({ statusCode: 404, statusMessage: 'Person not found' })
  }
  return await withOrgPermission(event, { appId: 'feedback' }, 'feedback.write', async (tx, ctx) => {
    // Only someone who can see one of the person's items may change their link.
    const seen = await tx
      .selectFrom('feedback_items as fi')
      .innerJoin('records_entries as re', 're.id', 'fi.record_id')
      .innerJoin('projects as p', join => join.on(sql<boolean>`p.id::text = re.data->>'project'`))
      .select('fi.record_id')
      .where('fi.submitter_id', '=', id)
      .where(sql<SqlBool>`(
        p.visibility is distinct from 'teams'
        or exists (select 1 from feedback_project_teams tt join group_members gm on gm.group_id = tt.group_id
                   where tt.container_id = p.id and gm.user_id = ${ctx.userId}::uuid)
      )`)
      .executeTakeFirst()
    if (!seen) throw createError({ statusCode: 404, statusMessage: 'Person not found' })
    const linkUrl = await rotateSubmitterLink(tx, id)
    logUpdate('feedback_submitters', id, ctx.userId, { link: 'rotated' })
    return { linkUrl }
  })
})
