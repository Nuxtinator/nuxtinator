import { type Kysely, sql } from 'kysely'

// Rewrites crm_channels.value to its plain form: a formatted phone number
// becomes its canonical digits, and an email typed as "Name <address>" or
// "mailto:address" becomes the address alone. A value changes only when its
// plain form matches the row's normalized_value, so no row changes identity.

function plainEmail(value: string): string {
  let v = value.trim()
  const angled = v.match(/<([^<>]*)>\s*$/)
  if (angled) v = angled[1]!.trim()
  if (v.toLowerCase().startsWith('mailto:')) v = v.slice(7)
  return v
}

export async function up(db: Kysely<unknown>): Promise<void> {
  // A handle made of digits ("@1234567") normalizes like a phone number and is left as typed.
  await sql`
    update crm_channels
    set value = normalized_value
    where value <> normalized_value
      and left(value, 1) <> '@'
      and normalized_value ~ '^[+]?[0-9]{7,15}$'
      and (case when left(value, 1) = '+' then '+' else '' end) || regexp_replace(value, '[^0-9]', '', 'g') = normalized_value
  `.execute(db)

  const rows = await sql<{ id: string, value: string, normalized_value: string }>`
    select id, value, normalized_value from crm_channels
    where value like '%<%>%' or value ilike 'mailto:%'
  `.execute(db)
  for (const row of rows.rows) {
    const plain = plainEmail(row.value)
    if (plain === row.value || plain.toLowerCase() !== row.normalized_value) continue
    await sql`update crm_channels set value = ${plain} where id = ${row.id}`.execute(db)
  }
}

export async function down(): Promise<void> {}
