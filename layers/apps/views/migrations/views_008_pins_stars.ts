import { type Kysely, sql } from 'kysely'

// Views pinned for the whole org, in the order they were arranged, and the
// views each person stars for themselves. Both go with their view.
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('views_pins')
    .addColumn('view_id', 'uuid', col => col.primaryKey().references('views_definitions.id').onDelete('cascade'))
    .addColumn('position', 'integer', col => col.notNull())
    .addColumn('pinned_by', 'uuid', col => col.references('users.id').onDelete('set null'))
    .addColumn('created_at', 'timestamptz', col => col.notNull().defaultTo(sql`now()`))
    .execute()

  await db.schema
    .createTable('views_stars')
    .addColumn('user_id', 'uuid', col => col.notNull().references('users.id').onDelete('cascade'))
    .addColumn('view_id', 'uuid', col => col.notNull().references('views_definitions.id').onDelete('cascade'))
    .addColumn('created_at', 'timestamptz', col => col.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint('views_stars_pk', ['user_id', 'view_id'])
    .execute()
  await db.schema.createIndex('views_stars_view_idx').on('views_stars').column('view_id').execute()
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('views_stars').execute()
  await db.schema.dropTable('views_pins').execute()
}
