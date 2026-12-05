// Header-based helpers for inbound mail (the mail kernel parses the MIME).
//
// The `From` header is never trusted on its own, and neither is any other
// header of the message: whether the sender is genuine is the mail kernel's
// verdict (`isAuthenticated`), which gates side effects like channel
// ownership verification and courtesy replies.
import type { InboundAuthentication } from '@nuxtinator/mail/kernel'

export interface InboxInboundHeaders {
  get(name: string): string | null
  getAll(name: string): string[]
}

// Extract the bare email address from a `From`-style header value.
export function inboxExtractEmailAddress(value: string | null | undefined): string | null {
  if (!value) return null
  const angle = value.match(/<([^>]+)>/)
  const bare = (angle ? angle[1]! : value).trim().toLowerCase()
  const match = bare.match(/[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+/)
  return match ? match[0] : null
}

// Extract a display name from a `From`-style header value (everything before
// the angle brackets).
export function inboxExtractDisplayName(value: string | null | undefined): string | null {
  if (!value) return null
  const angle = value.match(/^\s*"?([^"<]*?)"?\s*</)
  const name = angle?.[1]?.trim()
  return name || null
}

// What the mail kernel's verdict rested on, as one line stored beside the
// message. Null when nothing checked the sender.
export function inboxDescribeAuthentication(auth: InboundAuthentication): string | null {
  if (auth.source === 'none') return null
  return [
    `source=${auth.source}`,
    `dmarc=${auth.dmarc}`,
    ...auth.dkim.map(d => `dkim=${d.result} header.d=${d.domain}`),
    `spf=${auth.spf}`
  ].join('; ')
}

// Detect auto-responders / bounces so the inbox doesn't ping-pong with bots
// (suppresses auto-ack and courtesy replies).
export function inboxIsAutoResponderOrBounce(headers: InboxInboundHeaders, fromEmail: string | null): boolean {
  const autoSubmitted = headers.get('auto-submitted')
  if (autoSubmitted && autoSubmitted.toLowerCase() !== 'no') return true

  const precedence = (headers.get('precedence') || '').toLowerCase()
  if (precedence === 'bulk' || precedence === 'auto_reply' || precedence === 'list') return true

  if (headers.get('x-autoreply') || headers.get('x-autorespond')) return true

  const local = (fromEmail || '').split('@')[0]?.toLowerCase() || ''
  if (['mailer-daemon', 'no-reply', 'noreply', 'postmaster'].includes(local)) return true

  return false
}

// Detect a vacation / out-of-office auto-reply specifically — a strict subset
// of inboxIsAutoResponderOrBounce that EXCLUDES bounces and bulk/list mail.
// Used to auto-close the conversation so an OOO reply doesn't re-open it or
// ping staff. Bounces are deliberately not matched (they signal a delivery
// failure worth surfacing, and normally arrive via the delivery webhook →
// suppression, not the inbound route).
export function inboxIsVacationAutoReply(headers: InboxInboundHeaders, fromEmail: string | null): boolean {
  // System / bounce senders are never treated as a vacation reply.
  const local = (fromEmail || '').split('@')[0]?.toLowerCase() || ''
  if (['mailer-daemon', 'no-reply', 'noreply', 'postmaster'].includes(local)) return false

  // RFC 3834: vacation responders mark themselves `auto-replied`.
  // Bounces / DSNs use `auto-generated`, which is deliberately NOT matched.
  const autoSubmitted = (headers.get('auto-submitted') || '').toLowerCase()
  if (autoSubmitted === 'auto-replied') return true

  // Non-standard but common auto-reply markers.
  const precedence = (headers.get('precedence') || '').toLowerCase()
  if (precedence === 'auto_reply') return true
  if (headers.get('x-autoreply') || headers.get('x-autorespond')) return true

  return false
}
