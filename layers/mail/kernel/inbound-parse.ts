// Raw RFC 822 → InboundMail. Every provider hands the kernel the raw message,
// so there is one parser. The SMTP envelope recipients come from the
// provider; the header To is only a last resort. The message's own headers
// never decide whether its sender is genuine: a sender can write any of them.
import PostalMime from 'postal-mime'
import { domainsAlign, hasOneFromHeader, verifyDkim } from './dkim'
import type { DnsLookup } from './dns'
import type { InboundAuthentication, InboundHeaders, InboundMail } from './types'

type PostalAddress = { name: string, address?: string, group?: { name: string, address: string }[] }

function flatten(list: PostalAddress[] | undefined): string[] {
  const out: string[] = []
  for (const a of list ?? []) {
    if (a.address) out.push(a.address.toLowerCase())
    for (const g of a.group ?? []) if (g.address) out.push(g.address.toLowerCase())
  }
  return out
}

function headerMap(headers: { key: string, value: string }[]): InboundHeaders {
  const map = new Map<string, string[]>()
  for (const h of headers) {
    const key = h.key.toLowerCase()
    map.set(key, [...(map.get(key) ?? []), h.value])
  }
  return {
    get: name => map.get(name.toLowerCase())?.[0] ?? null,
    getAll: name => map.get(name.toLowerCase()) ?? []
  }
}

function domainOf(email: string | null | undefined): string | null {
  if (!email) return null
  const at = email.lastIndexOf('@')
  return at === -1 ? null : email.slice(at + 1).toLowerCase()
}

export interface Envelope {
  to?: string[]
  from?: string | null
  spamScore?: number | null
  // The receiving provider's own verdict, taken from outside the message.
  authentication?: Omit<InboundAuthentication, 'source'>
}

export async function parseInbound(raw: Buffer, envelope: Envelope = {}): Promise<InboundMail> {
  const email = await PostalMime.parse(raw, { attachmentEncoding: 'arraybuffer' })
  const headers = headerMap(email.headers)
  const from = email.from && 'address' in email.from && email.from.address
    ? { address: email.from.address.toLowerCase(), name: email.from.name || null }
    : null
  const to = flatten(email.to as PostalAddress[] | undefined)
  const cc = flatten(email.cc as PostalAddress[] | undefined)
  const envelopeTo = (envelope.to ?? []).map(a => a.trim().toLowerCase()).filter(Boolean)

  return {
    raw,
    envelopeTo: envelopeTo.length > 0 ? envelopeTo : to,
    envelopeFrom: envelope.from ?? email.returnPath ?? null,
    messageId: email.messageId ?? null,
    inReplyTo: email.inReplyTo ?? null,
    references: (email.references ?? '').split(/\s+/).filter(Boolean),
    from,
    to,
    cc,
    subject: email.subject ?? '',
    text: email.text ?? null,
    html: email.html ?? null,
    headers,
    attachments: email.attachments.map(a => ({
      filename: a.filename ?? 'attachment',
      contentType: a.mimeType,
      data: Buffer.from(a.content as ArrayBuffer),
      cid: a.contentId ? a.contentId.replace(/^<|>$/g, '') : null,
      inline: a.disposition === 'inline'
    })),
    authentication: envelope.authentication
      ? { source: 'provider', ...envelope.authentication }
      : { source: 'none', dmarc: 'none', dkim: [], spf: 'none' },
    spamScore: envelope.spamScore ?? null
  }
}

// The kernel's own check, for mail no provider vouched for: the DKIM
// signatures that align with the From domain, verified from the raw message.
export async function verifyAuthentication(mail: InboundMail, dns: DnsLookup): Promise<InboundAuthentication> {
  const fromDomain = domainOf(mail.from?.address)
  return { source: 'dkim', dmarc: 'none', dkim: fromDomain ? await verifyDkim(mail.raw, fromDomain, dns) : [], spf: 'none' }
}

// One From header naming one address. With more, the sender a reader sees
// and the one that was checked could differ.
function hasSingleFrom(mail: InboundMail): boolean {
  const all = mail.headers.getAll('from')
  if (all.length !== 1 || !hasOneFromHeader(mail.raw)) return false
  const outsideQuotes = all[0]!.replace(/"(?:[^"\\]|\\.)*"/g, '').replace(/\([^()]*\)/g, '')
  return !/[,;]/.test(outsideQuotes)
}

// DMARC pass, or DKIM pass aligned with the From domain: the sender controls
// the From address.
export function isAuthenticated(mail: InboundMail): boolean {
  if (mail.authentication.source === 'none' || !hasSingleFrom(mail)) return false
  if (mail.authentication.dmarc === 'pass') return true
  const fromDomain = domainOf(mail.from?.address)
  if (!fromDomain) return false
  return mail.authentication.dkim.some(d => d.result === 'pass' && domainsAlign(d.domain, fromDomain))
}
