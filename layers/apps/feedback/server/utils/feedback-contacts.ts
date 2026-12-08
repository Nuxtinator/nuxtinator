// The CRM contacts of people who send feedback, when the CRM layer is loaded.
// A person and a contact are linked by email address: a contact holding the
// address the person wrote from matches everything they sent from it. The CRM
// tables are queried in raw SQL because a host without CRM has neither the
// tables nor their types; callers check `crmContactsLoaded()` first.

import { sql, type Transaction } from 'kysely'
import type { Database } from '#core/server/database/schema'
import type { TenantContext } from '#tenant/server'
import { getRecordTypeFields, getRegisteredRecordType, normalizeChannelValue, recordsNamesOf, requireRecordType } from '#records/server'

type Tx = Transaction<Database>

export const CONTACTS_RECORD_TYPE = 'contacts'

export function crmContactsLoaded(): boolean {
  return !!getRegisteredRecordType(CONTACTS_RECORD_TYPE)
}

// Whether the caller can use contacts here: the CRM layer is loaded and its
// app is on for the org and open to them.
export async function contactsOpenTo(tx: Tx, ctx: TenantContext): Promise<boolean> {
  if (!crmContactsLoaded()) return false
  try {
    await requireRecordType(tx, CONTACTS_RECORD_TYPE, ctx)
    return true
  } catch {
    return false
  }
}

// The contacts field that holds email addresses.
export async function contactEmailFieldKey(tx: Tx): Promise<string | null> {
  const defs = await getRecordTypeFields(tx, CONTACTS_RECORD_TYPE)
  const def = defs.find(d => !d.orphan && d.kind === 'communication_channel' && d.channelType === 'email')
  return def?.key ?? null
}

// Every contact holding each address, whether or not the caller can see it,
// keyed by the address in lower case.
export async function contactIdsByEmail(tx: Tx, emails: Array<string | null>): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>()
  const keys = [...new Set(emails.filter((e): e is string => !!e).map(normalizedEmail))]
  if (keys.length === 0 || !crmContactsLoaded()) return out
  const { rows } = await sql<{ email: string, record_id: string }>`
    select distinct ch.normalized_value as email, cc.record_id
    from crm_channels ch
    join crm_contact_channels cc on cc.channel_id = ch.id
    join records_entries re on re.id = cc.record_id
    where ch.channel_type = 'email'
      and re.record_type = ${CONTACTS_RECORD_TYPE}
      and ch.normalized_value in (${sql.join(keys)})
  `.execute(tx)
  for (const r of rows) out.set(r.email, [...(out.get(r.email) ?? []), r.record_id])
  return out
}

// Those of `ids` the caller can open, with their names.
export async function visibleContacts(tx: Tx, ctx: TenantContext, ids: string[]): Promise<Array<{ id: string, name: string }>> {
  const named = await recordsNamesOf(tx, ctx, ids)
  return named.filter(n => n.typeKey === CONTACTS_RECORD_TYPE).map(n => ({ id: n.id, name: n.name }))
}

// The addresses a contact holds, in lower case.
export async function contactEmails(tx: Tx, contactId: string): Promise<string[]> {
  const { rows } = await sql<{ email: string }>`
    select distinct ch.normalized_value as email
    from crm_contact_channels cc
    join crm_channels ch on ch.id = cc.channel_id
    where cc.record_id = ${contactId} and ch.channel_type = 'email'
  `.execute(tx)
  return rows.map(r => r.email)
}

export function normalizedEmail(email: string): string {
  return normalizeChannelValue('email', email).normalized
}
