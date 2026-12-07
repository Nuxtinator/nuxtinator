import { type Kysely, sql } from 'kysely'

// What a message to the person is: an ordinary message, or the team's message
// that marked the item done (telling them what was done about it).
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`
    ALTER TABLE feedback_messages
      ADD COLUMN kind text NOT NULL DEFAULT 'message' CHECK (kind IN ('message', 'resolution'))
  `.execute(db)
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE feedback_messages DROP COLUMN IF EXISTS kind`.execute(db)
}
