// The "consent" filter operator the channels storage driver adds to address
// fields: { purpose, status } where status is opt_in, opt_out or none. A
// record matches when any one of the field's addresses does; a suppressed
// address isn't opted in; "none" means the field has addresses and none of
// them has a consent row for the purpose. Consent rows are read in the
// caller's transaction, so RLS scopes them to the org.

import { sql, type SqlBool } from 'kysely'
import type { RecordsFieldSetting, RecordsFilterExtraOp, RecordsFilterHelpers } from '#records/server'
import { getRegisteredConsentPurposes, isRegisteredConsentPurpose } from './crm-registry'
import { channelSuppressedSql } from './suppression'

const CONSENT_STATUSES = [
  { value: 'opt_in', label: 'is opted in' },
  { value: 'opt_out', label: 'is opted out' },
  { value: 'none', label: 'is not recorded' }
]

// Hidden purposes aren't offered, as in the consent panel.
export function consentFilterOps(): RecordsFilterExtraOp[] {
  const purposes = getRegisteredConsentPurposes().filter(p => !p.hidden)
  if (purposes.length === 0) return []
  return [{
    op: 'consent',
    label: 'consent for',
    params: [
      { key: 'purpose', label: 'Purpose', choices: purposes.map(p => ({ value: p.key, label: p.title })) },
      { key: 'status', label: 'Status', choices: CONSENT_STATUSES }
    ]
  }]
}

export function consentFilter(
  def: RecordsFieldSetting,
  op: string,
  value: Record<string, string>,
  { badFilter }: RecordsFilterHelpers
) {
  if (op !== 'consent') badFilter(def.key, `'${op}' is not supported for channel fields`)
  const { purpose, status } = value
  if (!purpose || !isRegisteredConsentPurpose(purpose)) badFilter(def.key, `unknown consent purpose "${purpose}"`)
  const withConsent = (status: 'opt_in' | 'opt_out' | null) => sql`exists (
    select 1 from crm_contact_channels fc
    join crm_channel_consents k on k.channel_id = fc.channel_id
    where fc.record_id = records_entries.id and fc.field_key = ${def.key}
      and k.purpose = ${purpose}
      ${status ? sql`and k.status = ${status}` : sql``}
      ${status === 'opt_in' ? sql`and not ${channelSuppressedSql(sql.ref('fc.channel_id'))}` : sql``}
  )`
  switch (status) {
    case 'opt_in':
    case 'opt_out':
      return sql<SqlBool>`${withConsent(status)}`
    case 'none':
      return sql<SqlBool>`(exists (
        select 1 from crm_contact_channels fc
        where fc.record_id = records_entries.id and fc.field_key = ${def.key}
      ) and not ${withConsent(null)})`
    default:
      return badFilter(def.key, 'consent status must be opt_in, opt_out or none')
  }
}
