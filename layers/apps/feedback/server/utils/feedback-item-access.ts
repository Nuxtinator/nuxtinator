// The checks every member-facing item route runs: the caller can read
// feedback, sees this item, is on its project's teams (404 otherwise, as for
// any team-limited project), and (for writes) may change it. A feedback record
// made through the records routes (a card added on the board) gets its
// feedback row here, the first time a feedback route touches it.

import type { H3Event } from 'h3'
import { sql, type Transaction } from 'kysely'
import type { Database } from '#core/server/database/schema'
import type { TenantContext } from '#tenant/server'
import { assertRecordVisible, canUpdateRecord, requireRecordType, requireTypePermission } from '#records/server'
import { FEEDBACK_RECORD_TYPE } from '../../app/utils/manifests/feedback'
import { assertFeedbackProjectAccess, getFeedbackTeamScope } from './project-teams'

type Tx = Transaction<Database>

export async function requireFeedbackItem(event: H3Event, tx: Tx, ctx: TenantContext, recordId: string, access: 'read' | 'update' = 'read'): Promise<void> {
  await requireRecordType(tx, FEEDBACK_RECORD_TYPE, ctx)
  await requireTypePermission(tx, ctx, FEEDBACK_RECORD_TYPE, 'read')
  await assertRecordVisible(tx, ctx, FEEDBACK_RECORD_TYPE, recordId)
  const row = await tx
    .selectFrom('records_entries')
    .select(sql<string | null>`data->>'project'`.as('project_id'))
    .where('id', '=', recordId)
    .executeTakeFirst()
  if (row?.project_id) {
    await assertFeedbackProjectAccess(tx, await getFeedbackTeamScope(event, tx, ctx), row.project_id)
  }
  await tx
    .insertInto('feedback_items')
    .values({ record_id: recordId, source: 'team' })
    .onConflict(oc => oc.column('record_id').doNothing())
    .execute()
  if (access === 'update' && !(await canUpdateRecord(tx, ctx, FEEDBACK_RECORD_TYPE, recordId))) {
    throw createError({ statusCode: 403, statusMessage: 'You can\'t change this feedback.' })
  }
}
