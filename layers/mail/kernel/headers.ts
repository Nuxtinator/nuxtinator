import type { OutgoingMail } from './types'

// A header value on one line: control characters, CR and LF included, become
// a space, so a value can never start a header of its own.
export function oneLine(value: string): string {
  return value.replace(/\p{Cc}+/gu, ' ').trim()
}

// The headers every message carries beyond From/To/Subject/Reply-To.
export function buildMessageHeaders(m: OutgoingMail, messageId: string): Record<string, string> {
  const headers: Record<string, string> = {}
  for (const [name, value] of Object.entries(m.headers ?? {})) headers[name] = oneLine(String(value))
  headers['Message-Id'] = messageId
  if (m.inReplyTo) headers['In-Reply-To'] = oneLine(m.inReplyTo)
  if (m.references) headers['References'] = oneLine(m.references)
  if (m.unsubscribeUrl) {
    // RFC 8058 one-click unsubscribe.
    headers['List-Unsubscribe'] = `<${oneLine(m.unsubscribeUrl)}>`
    headers['List-Unsubscribe-Post'] = 'List-Unsubscribe=One-Click'
  }
  if (m.autoReply) {
    // RFC 3834: an automated reply, so other servers don't auto-reply back.
    headers['Auto-Submitted'] = 'auto-replied'
    headers['Precedence'] = 'bulk'
  }
  return headers
}
