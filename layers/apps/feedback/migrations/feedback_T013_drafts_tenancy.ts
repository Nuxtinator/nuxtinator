import { type Kysely, sql } from 'kysely'

// Per-app tenancy migration: adds `org_id` + RLS to the table feedback_017
// creates, the same way feedback_T012 scopes the conversation tables.

export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE feedback_drafts
      ADD COLUMN org_id uuid NOT NULL DEFAULT current_org_id()
        REFERENCES orgs(id) ON DELETE CASCADE
  `.execute(db)
  await sql`ALTER TABLE feedback_drafts ENABLE ROW LEVEL SECURITY`.execute(db)
  await sql`
    CREATE POLICY tenant_isolation ON feedback_drafts FOR ALL
      USING       (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
      WITH CHECK  (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
  `.execute(db)
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP POLICY IF EXISTS tenant_isolation ON feedback_drafts`.execute(db)
  await sql`ALTER TABLE feedback_drafts DISABLE ROW LEVEL SECURITY`.execute(db)
  await sql`ALTER TABLE feedback_drafts DROP COLUMN org_id`.execute(db)
}
