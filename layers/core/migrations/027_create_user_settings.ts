import { type Kysely, sql } from 'kysely'

// Per-user settings (`registerUserSetting`, read through `getUserSetting`). A
// row exists only when the user chose a value; defaults stay in code. RLS keys
// every row on `app.current_user`, so a user only ever sees their own.
//
// The tenancy layer adds a nullable `org_id` for settings kept per org and
// replaces the uniqueness and policy below (tenancy_027_retrofit_core_user_settings).
export async function up(db: Kysely<unknown>): Promise<void> {
  await db.schema
    .createTable('core_user_settings')
    .addColumn('id', 'uuid', col => col.primaryKey().defaultTo(sql`gen_random_uuid()`))
    .addColumn('user_id', 'uuid', col => col.notNull().references('users.id').onDelete('cascade'))
    .addColumn('namespace', 'text', col => col.notNull())
    .addColumn('key', 'text', col => col.notNull())
    .addColumn('value', 'jsonb', col => col.notNull())
    .addColumn('updated_at', 'timestamptz', col => col.notNull().defaultTo(sql`now()`))
    .addUniqueConstraint('core_user_settings_user_key', ['user_id', 'namespace', 'key'])
    .execute()

  await sql`ALTER TABLE core_user_settings ENABLE ROW LEVEL SECURITY`.execute(db)
  await sql`
    CREATE POLICY user_owner ON core_user_settings FOR ALL
      USING       (user_id = nullif(current_setting('app.current_user', true), '')::uuid)
      WITH CHECK  (user_id = nullif(current_setting('app.current_user', true), '')::uuid)
  `.execute(db)
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('core_user_settings').execute()
}
