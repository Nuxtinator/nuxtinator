import { type Kysely, sql } from 'kysely'

// Per-app tenancy migration: adds `org_id` + RLS to the tables feedback_013
// creates, the same way feedback_T010 scopes the other feedback tables. A
// submitter's email is unique per org, so that index leads with the org.

async function enableTenantScoping(db: Kysely<unknown>, table: string): Promise<void> {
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

async function disableTenantScoping(db: Kysely<unknown>, table: string): Promise<void> {
  await sql`DROP POLICY IF EXISTS tenant_isolation ON ${sql.ref(table)}`.execute(db)
  await sql`ALTER TABLE ${sql.ref(table)} DISABLE ROW LEVEL SECURITY`.execute(db)
  await sql`ALTER TABLE ${sql.ref(table)} DROP COLUMN org_id`.execute(db)
}

const TABLES = ['feedback_submitters', 'feedback_items', 'feedback_messages', 'feedback_reads']

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const table of TABLES) await enableTenantScoping(db, table)
  await sql`DROP INDEX feedback_submitters_email`.execute(db)
  await sql`CREATE UNIQUE INDEX feedback_submitters_email ON feedback_submitters (org_id, lower(email)) WHERE email IS NOT NULL`.execute(db)
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP INDEX feedback_submitters_email`.execute(db)
  for (const table of [...TABLES].reverse()) await disableTenantScoping(db, table)
  await sql`CREATE UNIQUE INDEX feedback_submitters_email ON feedback_submitters (lower(email)) WHERE email IS NOT NULL`.execute(db)
}
