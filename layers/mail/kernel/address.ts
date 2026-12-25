import crypto from 'node:crypto'
import { sql, type Expression, type ExpressionBuilder, type SqlBool } from 'kysely'
import type { ParsedAddress } from './types'

const ADDRESS_PART = '[^\\s\\p{Cc}@,;:<>()\\[\\]"\\\\]+'
const PLAIN_ADDRESS = new RegExp(`^${ADDRESS_PART}@${ADDRESS_PART}$`, 'u')

// True for exactly one bare address: nothing a mail header would read as a
// list, a display name, a comment or a second header.
export function isPlainAddress(value: string): boolean {
  return value.length <= 254 && PLAIN_ADDRESS.test(value)
}

// The address a recipient string names, lower-cased: the part in angle
// brackets when it carries a display name.
export function canonicalAddress(address: string): string {
  return (address.match(/<([^<>]*)>\s*$/)?.[1] ?? address).trim().toLowerCase()
}

// Hashes the canonical address, so every spelling of it has one hash. For a
// bare address this equals the SQL side's
// `encode(sha256(convert_to(lower(btrim(addr)), 'UTF8')), 'hex')`.
export function addressHash(address: string): string {
  return crypto.createHash('sha256').update(canonicalAddress(address), 'utf8').digest('hex')
}

export function parseAddress(address: string): ParsedAddress | null {
  const bare = (address.match(/<([^>]+)>/)?.[1] ?? address).trim().toLowerCase()
  const at = bare.lastIndexOf('@')
  if (at <= 0 || at === bare.length - 1) return null
  return { address: bare, local: bare.slice(0, at), domain: bare.slice(at + 1) }
}

export function domainOf(address: string): string | null {
  return parseAddress(address)?.domain ?? null
}

// The same rule as the SQL function `mail_is_suppressed`, as a NOT EXISTS for
// typed queries: `.where(eb => notSuppressed(eb, 'c.email', 'c.org_id'))`.
export function notSuppressed<DB, TB extends keyof DB>(
  _eb: ExpressionBuilder<DB, TB>,
  addressRef: string | Expression<string>,
  orgIdRef: string | Expression<string | null> | null
): Expression<SqlBool> {
  const addr = typeof addressRef === 'string' ? sql.ref(addressRef) : addressRef
  const org = orgIdRef === null ? sql`null::uuid` : typeof orgIdRef === 'string' ? sql.ref(orgIdRef) : orgIdRef
  return sql<SqlBool>`NOT EXISTS (
    SELECT 1 FROM mail_suppressions s
    WHERE s.cleared_at IS NULL
      AND s.address_hash = encode(sha256(convert_to(lower(btrim(${addr}::text)), 'UTF8')), 'hex')
      AND (s.scope = 'global'
        OR (s.scope = 'org' AND s.org_id = ${org}::uuid)
        OR (s.scope = 'host' AND ${org}::uuid IS NULL))
  )`
}
