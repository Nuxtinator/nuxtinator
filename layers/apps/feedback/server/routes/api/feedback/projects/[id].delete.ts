import { getRouterParam } from 'h3'
import { sql } from 'kysely'
import { withOrgPermission } from '#tenant/server'
import { FEEDBACK_RECORD_TYPE } from '../../../../../app/utils/manifests/feedback'
import { logDelete } from '#core/server/utils/activity-logger'
import { assertFeedbackProjectAccess, getFeedbackTeamScope } from '../../../../utils/project-teams'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')
  if (!id) throw createError({ statusCode: 400, statusMessage: 'id required' })

  return await withOrgPermission(event, { appId: 'feedback' }, 'feedback.write', async (tx, ctx) => {
    const scope = await getFeedbackTeamScope(event, tx, ctx)
    await assertFeedbackProjectAccess(tx, scope, id)

    // The project's items go with it; the record tables cascade and queue
    // their files for deletion.
    await tx
      .deleteFrom('records_entries')
      .where('record_type', '=', FEEDBACK_RECORD_TYPE)
      .where(sql`data->>'project'`, '=', id)
      .execute()

    const deleted = await tx
      .deleteFrom('projects')
      .where('id', '=', id)
      .returningAll()
      .executeTakeFirst()

    if (!deleted) throw createError({ statusCode: 404, statusMessage: 'Project not found' })

    logDelete('projects', id, ctx.userId, { name: deleted.name })
    return { success: true, project: deleted }
  })
})
