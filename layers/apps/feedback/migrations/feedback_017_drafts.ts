import { type Kysely, sql } from 'kysely'

// A saved reply to the person who sent a feedback item, waiting for someone on
// the team to review and send it: one per item, shared by the team, written in
// the app or by an AI app through MCP (`client_name`). `then_status` is what
// sending it does to the item. Its pictures are the record's files under
// `feedback:draft`.
//
// The record kernel's tables are renamed crm_* -> records_* by records_001,
// which sorts after this file, so on a fresh database the entries table still
// has its old name here. A foreign key follows its table through a rename.
export async function up(db: Kysely<unknown>): Promise<void> {
  const found = await sql<{ name: string | null }>`
    select coalesce(to_regclass('records_entries')::text, to_regclass('crm_records')::text) as name
  `.execute(db)
  const entries = found.rows[0]?.name
  if (!entries) throw new Error('feedback_017 needs the records layer: no records_entries (or crm_records) table')

  await sql`
    CREATE TABLE feedback_drafts (
      record_id uuid PRIMARY KEY REFERENCES ${sql.id(entries)}(id) ON DELETE CASCADE,
      markdown text NOT NULL,
      then_status text CHECK (then_status IN ('pending', 'done')),
      author_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
      client_name text,
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db)
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE IF EXISTS feedback_drafts`.execute(db)
}
