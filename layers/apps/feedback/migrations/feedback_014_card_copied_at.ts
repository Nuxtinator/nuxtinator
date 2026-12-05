import type { Kysely } from 'kysely'
import { sql } from 'kysely'

// Marks each old board card once it has been copied to a feedback item. The
// mark lives on the card, so deleting the item later doesn't make the card
// look uncopied and bring the item back on the next boot.
export async function up(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE cards ADD COLUMN IF NOT EXISTS copied_at timestamptz`.execute(db)
  await sql`
    UPDATE cards SET copied_at = now()
    WHERE copied_at IS NULL
      AND id IN (SELECT legacy_card_id FROM feedback_items WHERE legacy_card_id IS NOT NULL)
  `.execute(db)
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await sql`ALTER TABLE cards DROP COLUMN IF EXISTS copied_at`.execute(db)
}
