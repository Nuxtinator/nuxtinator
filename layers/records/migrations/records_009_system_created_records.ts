import { type Kysely, sql } from 'kysely'

// A record written by the system rather than a person (a public feedback
// form, a converted legacy row) has no creator.
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE records_entries ALTER COLUMN created_by DROP NOT NULL`.execute(db)
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE records_entries ALTER COLUMN created_by SET NOT NULL`.execute(db)
}
