import { type Kysely, sql } from 'kysely'

// Consents and pending consent requests belong to the user, like the token
// tables: a connection reaches every org the user is in, and each call is
// checked against the org it targets.

async function disableTenantScoping(db: Kysely<unknown>, table: string): Promise<void> {
  await sql`DROP POLICY IF EXISTS tenant_isolation ON ${sql.ref(table)}`.execute(db)
  await sql`ALTER TABLE ${sql.ref(table)} DISABLE ROW LEVEL SECURITY`.execute(db)
  await sql`ALTER TABLE ${sql.ref(table)} DROP COLUMN IF EXISTS org_id`.execute(db)
}

// The rows carry no org to restore, so going back clears them: pending
// requests expire within minutes, and a cleared consent asks again.
async function enableTenantScoping(db: Kysely<unknown>, table: string): Promise<void> {
  await sql`DELETE FROM ${sql.ref(table)}`.execute(db)
  await sql`
    ALTER TABLE ${sql.ref(table)}
      ADD COLUMN org_id uuid NOT NULL DEFAULT current_org_id()
        REFERENCES orgs(id) ON DELETE CASCADE
  `.execute(db)
  await sql`ALTER TABLE ${sql.ref(table)} ENABLE ROW LEVEL SECURITY`.execute(db)
  await sql`
    CREATE POLICY tenant_isolation ON ${sql.ref(table)} FOR ALL
      USING       (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
      WITH CHECK  (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
  `.execute(db)
}

export async function up(db: Kysely<unknown>): Promise<void> {
  await disableTenantScoping(db, 'oauth_pending_requests')
  await disableTenantScoping(db, 'oauth_consents')
}

// With every consent cleared, every connection is ended too, so each app asks
// again: refreshing a token doesn't check for a consent.
async function revokeAllTokens(db: Kysely<unknown>): Promise<void> {
  const reason = 'consents_cleared'
  await sql`
    UPDATE oauth_token_families SET revoked = true, revoked_reason = ${reason}, revoked_at = now()
    WHERE revoked = false
  `.execute(db)
  await sql`UPDATE oauth_access_tokens SET revoked = true, revoked_reason = ${reason} WHERE revoked = false`.execute(db)
  await sql`UPDATE oauth_refresh_tokens SET revoked = true, revoked_reason = ${reason} WHERE revoked = false`.execute(db)
  await sql`DELETE FROM oauth_authorization_codes WHERE used = false`.execute(db)
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await revokeAllTokens(db)
  await enableTenantScoping(db, 'oauth_consents')
  await enableTenantScoping(db, 'oauth_pending_requests')
}
