import { type Kysely, sql } from 'kysely'

// org_id + RLS for views_folders and views_folders_open.
const TABLES = ['views_folders', 'views_folders_open'] as const

export async function up(db: Kysely<unknown>): Promise<void> {
  for (const table of TABLES) {
    await sql`
      ALTER TABLE ${sql.table(table)}
        ADD COLUMN org_id uuid NOT NULL DEFAULT current_org_id()
          REFERENCES orgs(id) ON DELETE CASCADE
    `.execute(db)
    await sql`ALTER TABLE ${sql.table(table)} ENABLE ROW LEVEL SECURITY`.execute(db)
    await sql`
      CREATE POLICY tenant_isolation ON ${sql.table(table)} FOR ALL
        USING       (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
        WITH CHECK  (org_id = nullif(current_setting('app.current_org', true), '')::uuid)
    `.execute(db)
  }
}

export async function down(db: Kysely<unknown>): Promise<void> {
  for (const table of TABLES) {
    await sql`DROP POLICY IF EXISTS tenant_isolation ON ${sql.table(table)}`.execute(db)
    await sql`ALTER TABLE ${sql.table(table)} DISABLE ROW LEVEL SECURITY`.execute(db)
    await sql`ALTER TABLE ${sql.table(table)} DROP COLUMN org_id`.execute(db)
  }
}
