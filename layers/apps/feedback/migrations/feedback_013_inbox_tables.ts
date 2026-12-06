import { type Kysely, sql } from 'kysely'

// The tables behind feedback items, which are records of the `feedback` type:
// the people who send feedback (with the private link to their page), each
// item's own data (what the person sent, never edited), the conversation with
// them, and who on the team has read an item since its last reply.
//
// The record kernel's tables are renamed crm_* -> records_* by records_001,
// which sorts after this file, so on a fresh database the entries table still
// has its old name here. A foreign key follows its table through a rename.
export async function up(db: Kysely<unknown>): Promise<void> {
  const found = await sql<{ name: string | null }>`
    select coalesce(to_regclass('records_entries')::text, to_regclass('crm_records')::text) as name
  `.execute(db)
  const entries = found.rows[0]?.name
  if (!entries) throw new Error('feedback_013 needs the records layer: no records_entries (or crm_records) table')

  await sql`
    CREATE TABLE feedback_submitters (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      email text,
      name text NOT NULL DEFAULT '',
      user_id uuid REFERENCES users(id) ON DELETE SET NULL,
      link_hash text NOT NULL UNIQUE,
      link_ciphertext text NOT NULL,
      created_at timestamptz NOT NULL DEFAULT now(),
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db)
  await sql`CREATE UNIQUE INDEX feedback_submitters_email ON feedback_submitters (lower(email)) WHERE email IS NOT NULL`.execute(db)
  await sql`CREATE INDEX feedback_submitters_user ON feedback_submitters (user_id) WHERE user_id IS NOT NULL`.execute(db)

  await sql`
    CREATE TABLE feedback_items (
      record_id uuid PRIMARY KEY REFERENCES ${sql.id(entries)}(id) ON DELETE CASCADE,
      submitter_id uuid REFERENCES feedback_submitters(id) ON DELETE SET NULL,
      submitter_name text NOT NULL DEFAULT '',
      submission jsonb NOT NULL DEFAULT '{}'::jsonb,
      meta jsonb NOT NULL DEFAULT '{}'::jsonb,
      source text NOT NULL,
      reply_hash text UNIQUE,
      reply_ciphertext text,
      legacy_card_id uuid UNIQUE,
      last_inbound_at timestamptz,
      last_activity_at timestamptz NOT NULL DEFAULT now(),
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db)
  await sql`CREATE INDEX feedback_items_submitter ON feedback_items (submitter_id)`.execute(db)

  await sql`
    CREATE TABLE feedback_messages (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      record_id uuid NOT NULL REFERENCES ${sql.id(entries)}(id) ON DELETE CASCADE,
      direction text NOT NULL CHECK (direction IN ('in', 'out')),
      author_user_id uuid REFERENCES users(id) ON DELETE SET NULL,
      author_label text NOT NULL DEFAULT '',
      body text NOT NULL,
      via text NOT NULL CHECK (via IN ('widget', 'email', 'link', 'team')),
      sent_to text,
      created_at timestamptz NOT NULL DEFAULT now()
    )
  `.execute(db)
  await sql`CREATE INDEX feedback_messages_record ON feedback_messages (record_id, created_at)`.execute(db)

  await sql`
    CREATE TABLE feedback_reads (
      record_id uuid NOT NULL REFERENCES ${sql.id(entries)}(id) ON DELETE CASCADE,
      user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      read_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (record_id, user_id)
    )
  `.execute(db)
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`DROP TABLE IF EXISTS feedback_reads`.execute(db)
  await sql`DROP TABLE IF EXISTS feedback_messages`.execute(db)
  await sql`DROP TABLE IF EXISTS feedback_items`.execute(db)
  await sql`DROP TABLE IF EXISTS feedback_submitters`.execute(db)
}
