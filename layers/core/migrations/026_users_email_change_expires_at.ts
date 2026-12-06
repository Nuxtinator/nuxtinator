import type { Kysely } from 'kysely'

// When a pending email change (`pending_email`, `email_change_token`) stops
// being confirmable. A pending change without one counts as expired.
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('users')
    .addColumn('email_change_expires_at', 'timestamptz')
    .execute()
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('users')
    .dropColumn('email_change_expires_at')
    .execute()
}
