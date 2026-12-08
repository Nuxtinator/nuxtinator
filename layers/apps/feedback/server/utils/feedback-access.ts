// Who sees feedback items, and the two things an item's refs point at.
//
// Items are records of the `feedback` type. Members hold no `feedback.view_all`;
// they see the items of every project they can see (an org-wide project, or a
// team-limited one they're on), through a records visibility source, and edit
// them with the type's update permission. The project and the person who sent
// an item are refs to this layer's own rows.

import { sql, type Expression, type ExpressionBuilder, type SqlBool, type Transaction } from 'kysely'
import type { Database } from '#core/server/database/schema'
import type { TenantContext } from '#tenant/server'
import { recordsLinkFor, type RecordsRefSource, type RecordsVisibilitySource } from '#records/server'
import { getTeamScope, teamVisible } from '#core/server/utils/team-access'
import type { H3Event } from 'h3'
import { FEEDBACK_RECORD_TYPE } from '../../app/utils/manifests/feedback'
import { CONTACTS_RECORD_TYPE, contactIdsByEmail, normalizedEmail, visibleContacts } from './feedback-contacts'

type Tx = Transaction<Database>

// The acting "user" of writes the system makes for a feedback item (a widget
// submission, a reply that arrives by email, converting a legacy card). It is
// never stored: records writes made with it pass `system`, and the ref sources
// below let it name any project or submitter.
export const FEEDBACK_SYSTEM_USER = '00000000-0000-0000-0000-000000000000'

// Shaped for both kernels' contexts (single mode's orgId is null).
export function feedbackSystemContext(orgId: string | null): TenantContext {
  return { userId: FEEDBACK_SYSTEM_USER, orgId, orgSlug: '', orgName: '', role: null, roles: [], perms: new Set(), clientId: null } as unknown as TenantContext
}

function isSystem(ctx: TenantContext): boolean {
  return ctx.userId === FEEDBACK_SYSTEM_USER
}

// Item rows whose project `userId` can see: an org-wide project, or one of the
// teams they're on.
function projectVisibleTo(eb: ExpressionBuilder<any, any>, userId: string): Expression<SqlBool> {
  return eb.exists(
    eb.selectFrom('projects as fp')
      .select('fp.id')
      .where(sql<SqlBool>`fp.id::text = records_entries.data->>'project'`)
      .where(sql<SqlBool>`(
        fp.visibility is distinct from 'teams'
        or exists (
          select 1 from feedback_project_teams tt
          join group_members gm on gm.group_id = tt.group_id
          where tt.container_id = fp.id and gm.user_id = ${userId}::uuid
        )
      )`)
  )
}

export const feedbackVisibilitySource: RecordsVisibilitySource = {
  id: 'feedback:projects',
  predicate: (eb, { userId, typeKey }) =>
    typeKey === FEEDBACK_RECORD_TYPE ? projectVisibleTo(eb, userId) : sql<SqlBool>`false`
}

// Projects the caller can see, for ref resolution and the project picker.
async function visibleProjectIds(tx: Tx, ctx: TenantContext, ids: string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  if (isSystem(ctx)) {
    const rows = await tx.selectFrom('projects').select('id').where('id', 'in', ids).execute()
    return new Set(rows.map(r => r.id))
  }
  const rows = await tx
    .selectFrom('projects')
    .select('id')
    .where('id', 'in', ids)
    .where(sql<SqlBool>`(
      projects.visibility is distinct from 'teams'
      or exists (
        select 1 from feedback_project_teams tt
        join group_members gm on gm.group_id = tt.group_id
        where tt.container_id = projects.id and gm.user_id = ${ctx.userId}::uuid
      )
    )`)
    .execute()
  return new Set(rows.map(r => r.id))
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const feedbackProjectRefSource: RecordsRefSource = {
  source: 'feedback-project',
  label: 'Project',
  async resolve(tx, ctx, ids) {
    const valid = ids.filter(id => UUID_RE.test(id))
    const out = new Map<string, { label: string, url?: string } | 'hidden'>()
    if (valid.length === 0) return out
    const rows = await tx.selectFrom('projects').select(['id', 'name']).where('id', 'in', valid).execute()
    const visible = await visibleProjectIds(tx, ctx, rows.map(r => r.id))
    for (const r of rows) {
      out.set(r.id, visible.has(r.id) ? { label: r.name, url: `/feedback/projects/${r.id}` } : 'hidden')
    }
    return out
  },
  async search(tx, ctx, q, limit) {
    const rows = await tx
      .selectFrom('projects')
      .select(['id', 'name'])
      .$if(q.trim() !== '', qb => qb.where(sql<SqlBool>`name ilike ${`%${escapeLike(q.trim())}%`}`))
      .orderBy(sql`lower(name)`)
      .limit(200)
      .execute()
    const visible = await visibleProjectIds(tx, ctx, rows.map(r => r.id))
    return rows.filter(r => visible.has(r.id)).slice(0, limit).map(r => ({ id: r.id, label: r.name }))
  }
}

// How a submitter reads in a ref: their name and email address.
export function submitterLabel(row: { name: string, email: string | null }): string {
  const name = row.name.trim()
  if (name && row.email) return `${name} (${row.email})`
  return name || row.email || 'Anonymous'
}

// A person who sent feedback is visible to whoever can see a project they
// wrote into.
function submitterVisibleTo(ctx: TenantContext) {
  return sql<SqlBool>`exists (
    select 1 from feedback_items fi
    join records_entries re on re.id = fi.record_id
    join projects fp on fp.id::text = re.data->>'project'
    where fi.submitter_id = feedback_submitters.id
      and (
        fp.visibility is distinct from 'teams'
        or exists (
          select 1 from feedback_project_teams tt
          join group_members gm on gm.group_id = tt.group_id
          where tt.container_id = fp.id and gm.user_id = ${ctx.userId}::uuid
        )
      )
  )`
}

function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, '\\$&')
}

export const feedbackSubmitterRefSource: RecordsRefSource = {
  source: 'feedback-submitter',
  label: 'Person',
  async resolve(tx, ctx, ids) {
    const valid = ids.filter(id => UUID_RE.test(id))
    const out = new Map<string, { label: string, url?: string } | 'hidden'>()
    if (valid.length === 0) return out
    const rows = await tx
      .selectFrom('feedback_submitters')
      .select(['id', 'name', 'email', isSystem(ctx) ? sql<boolean>`true`.as('visible') : submitterVisibleTo(ctx).as('visible')])
      .where('id', 'in', valid)
      .execute()
    // A person links to the first contact holding their address that the caller can open.
    const contactIds = isSystem(ctx) ? new Map<string, string[]>() : await contactIdsByEmail(tx, rows.filter(r => r.visible).map(r => r.email))
    const openable = new Set((await visibleContacts(tx, ctx, [...new Set([...contactIds.values()].flat())])).map(c => c.id))
    for (const r of rows) {
      if (!r.visible) {
        out.set(r.id, 'hidden')
        continue
      }
      const contactId = r.email ? contactIds.get(normalizedEmail(r.email))?.find(id => openable.has(id)) : undefined
      out.set(r.id, { label: submitterLabel(r), ...(contactId ? { url: await recordsLinkFor(tx, CONTACTS_RECORD_TYPE, contactId) } : {}) })
    }
    return out
  },
  async search(tx, ctx, q, limit) {
    const term = q.trim()
    const like = `%${escapeLike(term)}%`
    const rows = await tx
      .selectFrom('feedback_submitters')
      .select(['id', 'name', 'email'])
      .$if(!isSystem(ctx), qb => qb.where(submitterVisibleTo(ctx)))
      .$if(term !== '', qb => qb.where(sql<SqlBool>`(name ilike ${like} or email ilike ${like})`))
      .orderBy(sql`lower(name)`)
      .limit(limit)
      .execute()
    return rows.map(r => ({ id: r.id, label: submitterLabel(r) }))
  }
}

// 404 unless the caller can see the project; honours "show all teams".
export async function assertFeedbackProjectVisible(event: H3Event, tx: Tx, ctx: TenantContext, projectId: string): Promise<void> {
  if (!UUID_RE.test(projectId)) throw createError({ statusCode: 404, statusMessage: 'Project not found' })
  const scope = await getTeamScope(event, tx, ctx, 'feedback')
  const row = await tx
    .selectFrom('projects')
    .select('id')
    .where('id', '=', projectId)
    .where(teamVisible(scope, 'projects'))
    .executeTakeFirst()
  if (!row) throw createError({ statusCode: 404, statusMessage: 'Project not found' })
}
