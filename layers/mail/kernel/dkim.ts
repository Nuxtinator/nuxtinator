// DKIM verification (RFC 6376) of a raw message against the keys its signing
// domains publish in DNS. A signature passes only when it covers the whole
// body and the message's single From header, so a pass means the signing
// domain vouches for that From address.
import { createHash, createPublicKey, verify, type KeyObject } from 'node:crypto'
import { withTimeout } from './context'
import type { DnsLookup } from './dns'

export interface DkimVerdict {
  domain: string
  result: 'pass' | 'fail' | 'temperror'
}

interface RawHeader {
  name: string
  raw: string
}

type Canon = 'simple' | 'relaxed'

const MAX_SIGNATURES = 3
const DNS_TIMEOUT_MS = 5000
const MIN_RSA_BITS = 1024
const DNS_NAME = /^[a-z0-9_-]+(\.[a-z0-9_-]+)*$/i
const ED25519_SPKI_PREFIX = Buffer.from('302a300506032b6570032100', 'hex')

// Relaxed alignment: one domain is the other, or a subdomain of it.
export function domainsAlign(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false
  return a === b || a.endsWith('.' + b) || b.endsWith('.' + a)
}

interface Message {
  headers: RawHeader[]
  body: Buffer
}

// A header field line: a name of printable ASCII, then the colon.
const FIELD_LINE = /^[!-9;-~]+[ \t]*:/

// Reads the header block strictly: every line a field or a fold of one, up
// to the first empty line. Null for anything else, where a MIME parser could
// disagree on which lines are headers and where the body starts.
function readMessage(raw: Buffer): Message | null {
  const ends = [raw.indexOf('\n\n'), raw.indexOf('\n\r\n')].filter(i => i !== -1)
  const end = ends.length ? Math.min(...ends) : -1
  let head = (end === -1 ? raw : raw.subarray(0, end)).toString('latin1')
  // Without an empty line the message is all headers, its last line break included.
  if (end === -1) head = head.replace(/\r?\n$/, '')
  const bodyStart = end === -1 ? raw.length : end + (raw[end + 1] === 0x0d ? 3 : 2)
  const headers: RawHeader[] = []
  for (const line of head.split('\n').map(l => l.endsWith('\r') ? l.slice(0, -1) : l)) {
    const last = headers[headers.length - 1]
    if (last && /^[ \t]/.test(line)) {
      last.raw += `\r\n${line}`
    } else if (FIELD_LINE.test(line)) {
      headers.push({ name: line.slice(0, line.indexOf(':')).replace(/[ \t]+$/, '').toLowerCase(), raw: line })
    } else {
      return null
    }
  }
  return { headers, body: raw.subarray(bodyStart) }
}

// True when the message has exactly one From header, however it is spelled
// (`From :` included), so the sender a reader sees is the one that was checked.
export function hasOneFromHeader(raw: Buffer): boolean {
  return readMessage(raw)?.headers.filter(h => h.name === 'from').length === 1
}

function canonHeader(raw: string, mode: Canon): string {
  if (mode === 'simple') return `${raw}\r\n`
  const colon = raw.indexOf(':')
  const name = raw.slice(0, colon).replace(/[ \t]+$/, '').toLowerCase()
  const value = raw.slice(colon + 1).replace(/\r\n/g, '').replace(/[ \t]+/g, ' ').replace(/^ | $/g, '')
  return `${name}:${value}\r\n`
}

function canonBody(body: Buffer, mode: Canon): string {
  let lines = body.toString('latin1').split('\n').map(l => l.endsWith('\r') ? l.slice(0, -1) : l)
  if (mode === 'relaxed') lines = lines.map(line => line.replace(/[ \t]+/g, ' ').replace(/ $/, ''))
  while (lines.length && lines[lines.length - 1] === '') lines.pop()
  if (lines.length === 0) return mode === 'simple' ? '\r\n' : ''
  return `${lines.join('\r\n')}\r\n`
}

// A tag=value list; null when it is malformed or repeats a tag.
function parseTags(value: string): Map<string, string> | null {
  const out = new Map<string, string>()
  for (const part of value.replace(/\r\n/g, '').split(';')) {
    if (part.trim() === '') continue
    const eq = part.indexOf('=')
    if (eq === -1) return null
    const name = part.slice(0, eq).trim()
    if (out.has(name)) return null
    out.set(name, part.slice(eq + 1).trim())
  }
  return out
}

// The signature header with its b= value emptied, as the signer hashed it.
function withoutSignatureValue(raw: string): string {
  const colon = raw.indexOf(':')
  const parts = raw.slice(colon + 1).split(';')
  const at = parts.findIndex((part) => {
    const eq = part.indexOf('=')
    return eq !== -1 && part.slice(0, eq).replace(/[\r\n \t]/g, '') === 'b'
  })
  if (at !== -1) parts[at] = parts[at]!.slice(0, parts[at]!.indexOf('=') + 1)
  return raw.slice(0, colon + 1) + parts.join(';')
}

// The headers named in h=, each taken from the bottom of the message up, then
// the signature header itself without its trailing line break.
function signedData(headers: RawHeader[], signature: RawHeader, names: string[], mode: Canon): string {
  const remaining = new Map<string, RawHeader[]>()
  for (const h of headers) {
    if (h !== signature) remaining.set(h.name, [...(remaining.get(h.name) ?? []), h])
  }
  let data = ''
  for (const name of names) {
    const next = remaining.get(name)?.pop()
    if (next) data += canonHeader(next.raw, mode)
  }
  return data + canonHeader(withoutSignatureValue(signature.raw), mode).replace(/\r\n$/, '')
}

interface PublishedKey {
  key: KeyObject
  type: 'rsa' | 'ed25519'
  // The key's `s` flag: the signing identity may not be a subdomain.
  strict: boolean
}

function derKey(der: Buffer, type: 'spki' | 'pkcs1'): KeyObject | null {
  try {
    return createPublicKey({ key: der, format: 'der', type })
  } catch {
    return null
  }
}

function parseKeyRecord(record: string): PublishedKey | null {
  const t = parseTags(record)
  const p = t?.get('p')?.replace(/\s/g, '')
  if (!t || !p) return null
  if (t.has('v') && t.get('v') !== 'DKIM1') return null
  if (t.has('h') && !t.get('h')!.split(':').map(s => s.trim()).includes('sha256')) return null
  if (t.has('s') && !t.get('s')!.split(':').map(s => s.trim()).some(s => s === '*' || s === 'email')) return null
  const strict = (t.get('t') ?? '').split(':').map(s => s.trim()).includes('s')
  const der = Buffer.from(p, 'base64')
  const type = t.get('k') ?? 'rsa'
  if (type === 'rsa') {
    const key = derKey(der, 'spki') ?? derKey(der, 'pkcs1')
    if (!key || key.asymmetricKeyType !== 'rsa' || (key.asymmetricKeyDetails?.modulusLength ?? 0) < MIN_RSA_BITS) return null
    return { key, type, strict }
  }
  if (type === 'ed25519' && der.length === 32) {
    const key = derKey(Buffer.concat([ED25519_SPKI_PREFIX, der]), 'spki')
    return key ? { key, type, strict } : null
  }
  return null
}

async function checkSignature(
  message: Message,
  signature: RawHeader,
  t: Map<string, string>,
  dns: DnsLookup,
  now: number
): Promise<DkimVerdict['result']> {
  const algorithm = t.get('a')
  const domain = (t.get('d') ?? '').toLowerCase()
  const selector = t.get('s') ?? ''
  const b = (t.get('b') ?? '').replace(/\s/g, '')
  const bh = (t.get('bh') ?? '').replace(/\s/g, '')
  if (t.get('v') !== '1' || !b || !bh || !DNS_NAME.test(selector) || `${selector}._domainkey.${domain}`.length > 253) return 'fail'
  if (algorithm !== 'rsa-sha256' && algorithm !== 'ed25519-sha256') return 'fail'
  // A body length limit would leave anything appended after it unsigned.
  if (t.has('l')) return 'fail'
  const signed = (t.get('h') ?? '').split(':').map(n => n.trim().toLowerCase()).filter(Boolean)
  if (!signed.includes('from')) return 'fail'
  if (t.has('x') && !(Number(t.get('x')) * 1000 > now)) return 'fail'
  const identity = t.get('i')
  const identityDomain = identity ? identity.slice(identity.lastIndexOf('@') + 1).toLowerCase() : domain
  if (identityDomain !== domain && !identityDomain.endsWith('.' + domain)) return 'fail'

  const [headerMode = 'simple', bodyMode = 'simple'] = (t.get('c') ?? 'simple/simple').toLowerCase().split('/')
  if (!['simple', 'relaxed'].includes(headerMode) || !['simple', 'relaxed'].includes(bodyMode)) return 'fail'
  const bodyHash = createHash('sha256').update(canonBody(message.body, bodyMode as Canon), 'latin1').digest('base64')
  if (bodyHash !== bh) return 'fail'

  let records: string[]
  try {
    const lookup = await withTimeout(DNS_TIMEOUT_MS, () => dns.txt(`${selector}._domainkey.${domain}`))
    if (lookup.timedOut) return 'temperror'
    records = lookup.value
  } catch {
    return 'temperror'
  }
  const published = records.map(parseKeyRecord).find(Boolean)
  if (!published || (published.strict && identityDomain !== domain)) return 'fail'
  if (published.type !== (algorithm === 'rsa-sha256' ? 'rsa' : 'ed25519')) return 'fail'

  const data = Buffer.from(signedData(message.headers, signature, signed, headerMode as Canon), 'latin1')
  try {
    const ok = published.type === 'rsa'
      ? verify('sha256', data, published.key, Buffer.from(b, 'base64'))
      : verify(null, createHash('sha256').update(data).digest(), published.key, Buffer.from(b, 'base64'))
    return ok ? 'pass' : 'fail'
  } catch {
    return 'fail'
  }
}

// Checks the message's signatures whose domain aligns with `fromDomain`, the
// first few in header order. A message with more than one From header is
// never verified: the signature and the reader could mean different ones.
export async function verifyDkim(raw: Buffer, fromDomain: string, dns: DnsLookup, now: number = Date.now()): Promise<DkimVerdict[]> {
  const message = readMessage(raw)
  if (!message || message.headers.filter(h => h.name === 'from').length !== 1) return []
  const out: DkimVerdict[] = []
  for (const signature of message.headers.filter(h => h.name === 'dkim-signature')) {
    const t = parseTags(signature.raw.slice(signature.raw.indexOf(':') + 1))
    const domain = (t?.get('d') ?? '').toLowerCase()
    // A bare top-level domain would align with every domain under it.
    if (!t || !DNS_NAME.test(domain) || !domain.includes('.') || !domainsAlign(domain, fromDomain.toLowerCase())) continue
    out.push({ domain, result: await checkSignature(message, signature, t, dns, now) })
    if (out.length >= MAX_SIGNATURES) break
  }
  return out
}
