import { sql } from 'kysely'
import { withOrgPermission } from '#tenant/server'
import { teamVisible } from '#core/server/utils/team-access'
import { getFeedbackTeamScope, withFeedbackProjectTeams } from '../../../../utils/project-teams'
import { FEEDBACK_RECORD_TYPE } from '../../../../../app/utils/manifests/feedback'

export default defineEventHandler(async (event) => {
  return await withOrgPermission(event, { appId: 'feedback' }, 'feedback.read', async (tx, ctx) => {
    const scope = await getFeedbackTeamScope(event, tx, ctx)
    const rows = await tx
      .selectFrom('projects')
      .selectAll()
      .where(teamVisible(scope, 'projects'))
      .orderBy(sql`coalesce((post_meta->>'sort_order')::int, 9999)`)
      .orderBy('created_at')
      .execute()
    // Per project: open items, New ones, and ones the person wrote on since
    // the caller last opened them.
    const counts = rows.length > 0
      ? await tx
          .selectFrom('records_entries as re')
          .leftJoin('feedback_items as fi', 'fi.record_id', 're.id')
          .leftJoin('feedback_reads as fr', join => join.onRef('fr.record_id', '=', 're.id').on('fr.user_id', '=', ctx.userId))
          .select([
            sql<string>`re.data->>'project'`.as('project_id'),
            sql<number>`count(*)::int`.as('open'),
            sql<number>`count(*) filter (where re.status = 'new')::int`.as('new'),
            sql<number>`count(*) filter (where fi.last_inbound_at > coalesce(fr.read_at, '-infinity'::timestamptz))::int`.as('unread')
          ])
          .where('re.record_type', '=', FEEDBACK_RECORD_TYPE)
          .where('re.closed_at', 'is', null)
          .where(sql`re.data->>'project'`, 'in', rows.map(r => r.id))
          .groupBy(sql`re.data->>'project'`)
          .execute()
      : []
    const byProject = new Map(counts.map(c => [c.project_id, c]))
    return (await withFeedbackProjectTeams(tx, rows)).map(p => ({
      ...p,
      counts: {
        open: byProject.get(p.id)?.open ?? 0,
        new: byProject.get(p.id)?.new ?? 0,
        unread: byProject.get(p.id)?.unread ?? 0
      }
    }))
  })
})
