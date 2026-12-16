import { type Kysely, sql } from 'kysely'

// Folders that group the views on the landing page for the whole org, in the
// order they were arranged; a view sits in at most one. views_folders_open
// holds the folders each person expanded (collapsed is the default).
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('views_folders')
    .addColumn('id', 'uuid', col => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('name', 'text', col => col.notNull())
    .addColumn('position', 'integer', col => col.notNull())
    .addColumn('created_by', 'uuid', col => col.references('users.id').onDelete('set null'))
    .addColumn('created_at', 'timestamptz', col => col.notNull().defaultTo(sql`now()`))
    .execute()

  await db.schema
    .alterTable('views_definitions')
    .addColumn('folder_id', 'uuid', col => col.references('views_folders.id').onDelete('set null'))
    .execute()
  await db.schema.createIndex('views_definitions_folder_idx').on('views_definitions').column('folder_id').execute()

  await db.schema
    .createTable('views_folders_open')
    .addColumn('user_id', 'uuid', col => col.notNull().references('users.id').onDelete('cascade'))
    .addColumn('folder_id', 'uuid', col => col.notNull().references('views_folders.id').onDelete('cascade'))
    .addColumn('created_at', 'timestamptz', col => col.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint('views_folders_open_pk', ['user_id', 'folder_id'])
    .execute()
  await db.schema.createIndex('views_folders_open_folder_idx').on('views_folders_open').column('folder_id').execute()
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('views_folders_open').execute()
  await db.schema.alterTable('views_definitions').dropColumn('folder_id').execute()
  await db.schema.dropTable('views_folders').execute()
}
