// The board of one project's feedback (`builtin.feedback-board.<project id>`),
// a views built-in the project's page embeds. Anyone who can see the project
// opens it; its columns are the statuses, and dragging a card between them
// changes the item's status.

import { sql, type SqlBool, type Transaction } from 'kysely'
import type { Database } from '#core/server/database/schema'
import type { TenantContext } from '#tenant/server'
import { RECORDS_POSITION_KEY } from '#records/server'
import type { ViewsBuiltInView } from '#views/server'
import { FEEDBACK_RECORD_TYPE } from '../../app/utils/manifests/feedback'

type Tx = Transaction<Database>

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const FEEDBACK_BOARD_VIEW = 'feedback-board'

async function resolveProject(tx: Tx, ctx: TenantContext, param: string) {
  if (!UUID_RE.test(param)) return null
  const project = await tx
    .selectFrom('projects')
    .select(['id', 'name'])
    .where('id', '=', param)
    .where(sql<SqlBool>`(
      projects.visibility is distinct from 'teams'
      or ${ctx.perms.has('feedback.all_teams' as never)}
      or exists (
        select 1 from feedback_project_teams tt
        join group_members gm on gm.group_id = tt.group_id
        where tt.container_id = projects.id and gm.user_id = ${ctx.userId}::uuid
      )
    )`)
    .executeTakeFirst()
  if (!project) return null
  return {
    name: project.name,
    filter: { match: 'all' as const, rules: [{ field: 'project', op: 'is' as const, value: project.id }] }
  }
}

export const feedbackBoardView: ViewsBuiltInView = {
  key: FEEDBACK_BOARD_VIEW,
  name: 'Feedback board',
  icon: 'i-lucide-kanban',
  recordTypeKey: FEEDBACK_RECORD_TYPE,
  param: { resolve: resolveProject },
  tabs: [
    {
      key: 'board',
      name: 'Board',
      layout: 'kanban' as const,
      definition: { groupField: 'status', cardFields: ['type', 'submitter', 'assignee', 'priority', 'tags'], sort: { field: RECORDS_POSITION_KEY, dir: 'asc' as const } }
    },
    {
      key: 'table',
      name: 'Table',
      layout: 'table' as const,
      definition: { cardFields: ['status', 'type', 'submitter', 'assignee', 'priority', 'tags'] }
    }
  ]
}
