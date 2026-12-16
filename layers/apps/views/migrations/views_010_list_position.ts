import type { Kysely } from 'kysely'

// Where a view sits among the folders and views of its landing-page list, or
// among its folder's views, as people with views.pin arranged them. Null: no
// one placed it, so it follows the placed ones by name.
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('views_definitions').addColumn('list_position', 'integer').execute()
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.alterTable('views_definitions').dropColumn('list_position').execute()
}
