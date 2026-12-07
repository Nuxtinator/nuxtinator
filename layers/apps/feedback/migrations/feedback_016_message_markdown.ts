import { type Kysely, sql } from 'kysely'

// A team message written as rich text keeps its Markdown (with its pictures as
// `attachment:<file id>`) beside `body`, which holds it as plain text for
// previews, the widget and search. Messages without it are plain text.
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE feedback_messages ADD COLUMN markdown text`.execute(db)
  await sql`UPDATE feedback_messages SET markdown = body WHERE kind = 'resolution'`.execute(db)
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE feedback_messages DROP COLUMN IF EXISTS markdown`.execute(db)
}
