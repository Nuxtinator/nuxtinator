import { sql, type RawBuilder } from 'kysely'

// `users` rows that belong to an org. Raw SQL because the memberships table is
// typed only when the tenancy layer is loaded.
export function userInOrg(orgId: string): RawBuilder<boolean> {
  return sql<boolean>`exists (
    select 1 from memberships
    where memberships.user_id = users.id and memberships.org_id = ${orgId}
  )`
}
