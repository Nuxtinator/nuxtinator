import { type Kysely, sql } from 'kysely'

// Retrofits core's `core_user_settings` for multi-tenant mode. A setting
// registered `perOrg` keeps one value per user per org; any other has one per
// user (`org_id` NULL) that shows in every org. The store sets `org_id` itself,
// so the column has no default.
//
// RLS: an org row only in its org, a no-org row in any transaction, and either
// only for its user (the restrictive policy).
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE core_user_settings
      ADD COLUMN org_id uuid REFERENCES orgs(id) ON DELETE CASCADE
  `.execute(db)

  await sql`ALTER TABLE core_user_settings DROP CONSTRAINT IF EXISTS core_user_settings_user_key`.execute(db)
  await sql`
    CREATE UNIQUE INDEX core_user_settings_org_key ON core_user_settings (user_id, org_id, namespace, key)
      WHERE org_id IS NOT NULL
  `.execute(db)
  await sql`
    CREATE UNIQUE INDEX core_user_settings_user_key ON core_user_settings (user_id, namespace, key)
      WHERE org_id IS NULL
  `.execute(db)

  await sql`DROP POLICY IF EXISTS user_owner ON core_user_settings`.execute(db)
  await sql`
    CREATE POLICY tenant_isolation ON core_user_settings FOR ALL
      USING       (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
      WITH CHECK  (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
  `.execute(db)
  await sql`
    CREATE POLICY personal_user ON core_user_settings FOR ALL
      USING       (org_id IS NULL AND user_id = nullif(current_setting('app.current_user', true), '')::uuid)
      WITH CHECK  (org_id IS NULL AND user_id = nullif(current_setting('app.current_user', true), '')::uuid)
  `.execute(db)
  await sql`
    CREATE POLICY own_rows ON core_user_settings AS RESTRICTIVE FOR ALL
      USING       (user_id = nullif(current_setting('app.current_user', true), '')::uuid)
      WITH CHECK  (user_id = nullif(current_setting('app.current_user', true), '')::uuid)
  `.execute(db)
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP POLICY IF EXISTS own_rows ON core_user_settings`.execute(db)
  await sql`DROP POLICY IF EXISTS personal_user ON core_user_settings`.execute(db)
  await sql`DROP POLICY IF EXISTS tenant_isolation ON core_user_settings`.execute(db)
  await sql`DELETE FROM core_user_settings WHERE org_id IS NOT NULL`.execute(db)
  await sql`DROP INDEX IF EXISTS core_user_settings_user_key`.execute(db)
  await sql`DROP INDEX IF EXISTS core_user_settings_org_key`.execute(db)
  await sql`ALTER TABLE core_user_settings DROP COLUMN org_id`.execute(db)
  await sql`ALTER TABLE core_user_settings ADD CONSTRAINT core_user_settings_user_key UNIQUE (user_id, namespace, key)`.execute(db)
  await sql`
    CREATE POLICY user_owner ON core_user_settings FOR ALL
      USING       (user_id = nullif(current_setting('app.current_user', true), '')::uuid)
      WITH CHECK  (user_id = nullif(current_setting('app.current_user', true), '')::uuid)
  `.execute(db)
}
