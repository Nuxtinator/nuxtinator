import { sql, type RawBuilder, type Transaction } from 'kysely'
import type { Database } from '#core/server/database/schema'

// `users` rows that belong to an org. Raw SQL because the memberships table is
// typed only when the tenancy layer is loaded.
export function messagesUserInOrg(orgId: string): RawBuilder<boolean> {
  return sql<boolean>`exists (
    select 1 from memberships
    where memberships.user_id = users.id and memberships.org_id = ${orgId}
  )`
}

// The ids that are members of the org, or any real user in single mode (orgId null).
export async function messagesKnownUserIds(
  tx: Transaction<Database>,
  orgId: string | null,
  ids: string[]
): Promise<Set<string>> {
  let qb = tx.selectFrom('users').select('users.id').where('users.id', 'in', ids)
  if (orgId) qb = qb.where(messagesUserInOrg(orgId))
  return new Set((await qb.execute()).map(r => r.id))
}
