import { type Kysely, sql } from 'kysely'

// When a record last moved into a closed status (Done); null while it is
// open. The kernel sets it on every status write.
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE records_entries ADD COLUMN closed_at timestamptz`.execute(db)
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE records_entries DROP COLUMN closed_at`.execute(db)
}
