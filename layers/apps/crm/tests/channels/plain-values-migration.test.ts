// crm_015 rewrites stored channel values to their plain form, in single and
// multi mode: display names and phone formatting go, every row keeps its
// identity, and values of other formats stay as typed.
import { describe, it, expect, afterAll } from 'vitest'
import { randomUUID } from 'node:crypto'
import { Kysely, sql as ksql } from 'kysely'
import { PostgresJSDialect } from 'kysely-postgres-js'
import postgres from 'postgres'
import { getHostAdminDb } from '../helpers'
import { up as up015 } from '../../migrations/crm_015_plain_channel_values'

const sql = getHostAdminDb()

describe('crm_015', () => {
  const opened: { db: Kysely<unknown>, schema: string }[] = []
  afterAll(async () => {
    for (const { db, schema } of opened) {
      await db.destroy()
      await sql.unsafe(`DROP SCHEMA IF EXISTS ${schema} CASCADE`)
    }
  })

  // A scratch schema holding crm_channels with its identity index, shaped as
  // a single-mode database or as one where the tenancy retrofits have run.
  async function scratch(multi: boolean) {
    const schema = `crm_plain_mig_${multi ? 'multi' : 'single'}_${randomUUID().slice(0, 8)}`
    await sql.unsafe(`CREATE SCHEMA ${schema}`)
    const db = new Kysely<unknown>({
      dialect: new PostgresJSDialect({
        postgres: postgres(process.env.TEST_DATABASE_URL!, { prepare: false, onnotice: () => {}, max: 1, connection: { search_path: `${schema},public` } })
      })
    })
    opened.push({ db, schema })
    await ksql`
      create table crm_channels (
        id uuid primary key default gen_random_uuid(),
        channel_type text not null,
        value text not null,
        normalized_value text not null
        ${multi ? ksql`, org_id uuid not null` : ksql``}
      )
    `.execute(db)
    await ksql`
      create unique index crm_channels_identity_uniq
        on crm_channels (${multi ? ksql`org_id, ` : ksql``}channel_type, normalized_value)
    `.execute(db)
    return db
  }

  async function channel(db: Kysely<unknown>, type: string, value: string, normalized: string, orgId: string | null): Promise<string> {
    const cols = orgId
      ? ksql`(channel_type, value, normalized_value, org_id) values (${type}, ${value}, ${normalized}, ${orgId}::uuid)`
      : ksql`(channel_type, value, normalized_value) values (${type}, ${value}, ${normalized})`
    const { rows } = await ksql<{ id: string }>`insert into crm_channels ${cols} returning id`.execute(db)
    return rows[0]!.id
  }

  async function stored(db: Kysely<unknown>): Promise<Map<string, { value: string, normalized_value: string }>> {
    const { rows } = await ksql<{ id: string, value: string, normalized_value: string }>`
      select id, value, normalized_value from crm_channels
    `.execute(db)
    return new Map(rows.map(r => [r.id, { value: r.value, normalized_value: r.normalized_value }]))
  }

  it('single mode: keeps the bare address or number and leaves other values alone', async () => {
    const db = await scratch(false)
    const ids = {
      named: await channel(db, 'email', `Jane Doe ${'x'.repeat(3000)} <Jane@Example.com>`, 'jane@example.com', null),
      mailto: await channel(db, 'email', 'mailto:Bob@Example.com', 'bob@example.com', null),
      plain: await channel(db, 'email', 'Plain@Example.com', 'plain@example.com', null),
      phone: await channel(db, 'phone', '+1 (555) 010-0001', '+15550100001', null),
      local: await channel(db, 'whatsapp', '555.010.0002', '5550100002', null),
      handle: await channel(db, 'telegram', '@1234567', '1234567', null),
      freeform: await channel(db, 'note', 'Front desk <ask for Sam>', 'Front desk <ask for Sam>', null),
      mismatched: await channel(db, 'email', 'Someone <other@example.com>', 'someone@example.com', null)
    }
    await up015(db)

    const rows = await stored(db)
    expect(Object.fromEntries(Object.entries(ids).map(([k, id]) => [k, rows.get(id)]))).toEqual({
      named: { value: 'Jane@Example.com', normalized_value: 'jane@example.com' },
      mailto: { value: 'Bob@Example.com', normalized_value: 'bob@example.com' },
      plain: { value: 'Plain@Example.com', normalized_value: 'plain@example.com' },
      phone: { value: '+15550100001', normalized_value: '+15550100001' },
      local: { value: '5550100002', normalized_value: '5550100002' },
      handle: { value: '@1234567', normalized_value: '1234567' },
      freeform: { value: 'Front desk <ask for Sam>', normalized_value: 'Front desk <ask for Sam>' },
      mismatched: { value: 'Someone <other@example.com>', normalized_value: 'someone@example.com' }
    })

    // Running it again changes nothing.
    await up015(db)
    expect(await stored(db)).toEqual(rows)
  })

  it('multi mode: two orgs holding the same address both end up with it in plain form', async () => {
    const db = await scratch(true)
    const one = randomUUID()
    const two = randomUUID()
    const a = await channel(db, 'email', 'Family <Shared@Example.com>', 'shared@example.com', one)
    const b = await channel(db, 'email', 'The Family <shared@example.com>', 'shared@example.com', two)
    await up015(db)

    const rows = await stored(db)
    expect(rows.get(a)).toEqual({ value: 'Shared@Example.com', normalized_value: 'shared@example.com' })
    expect(rows.get(b)).toEqual({ value: 'shared@example.com', normalized_value: 'shared@example.com' })

    // The identity index still holds one row per address per org.
    const duplicate = await channel(db, 'email', 'shared@example.com', 'shared@example.com', one).catch(e => e)
    expect(String(duplicate.message)).toContain('crm_channels_identity_uniq')
  })
})
