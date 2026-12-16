import { type Kysely, sql } from 'kysely'

// The people records (contacts) a people field names, beside the users it
// names in records_user_refs. Deleting either record removes the row.
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('records_person_refs')
    .addColumn('record_id', 'uuid', col => col.notNull().references('records_entries.id').onDelete('cascade'))
    .addColumn('field_key', 'text', col => col.notNull())
    .addColumn('person_id', 'uuid', col => col.notNull().references('records_entries.id').onDelete('cascade'))
    .addColumn('created_by', 'uuid', col => col.references('users.id').onDelete('set null'))
    .addColumn('created_at', 'timestamptz', col => col.notNull().defaultTo(sql`now()`))
    .addPrimaryKeyConstraint('records_person_refs_pk', ['record_id', 'field_key', 'person_id'])
    .execute()
  await db.schema
    .createIndex('records_person_refs_person_idx')
    .on('records_person_refs')
    .columns(['person_id', 'field_key'])
    .execute()
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('records_person_refs').execute()
}
