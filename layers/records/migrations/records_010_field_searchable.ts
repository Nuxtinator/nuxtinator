import type { Kysely } from 'kysely'

// An admin's choice of whether text search matches a field. NULL means the
// code default (the manifest's, else the field kind's).
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('records_fields')
    .addColumn('searchable_override', 'boolean')
    .execute()
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .alterTable('records_fields')
    .dropColumn('searchable_override')
    .execute()
}
