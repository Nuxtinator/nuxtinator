// Pure channel-value normalization. Every address that enters the channel
// service passes through here so that one identity ("JD <JD@Example.com>",
// "jd@example.com") always resolves to the same address identity. The
// kernel uses the url format for link fields; the crm layer's channel
// service uses all five. No DB, no I/O — safe to call from validation paths,
// seeds and tests alike.

import { createHash } from 'node:crypto'

/** The five code-owned value formats (the crm mirrors them in a CHECK constraint). */
export type ChannelValueFormat = 'email' | 'phone' | 'handle' | 'url' | 'freeform'

export interface NormalizedChannelValue {
  /** Canonical comparable form of the raw input. */
  normalized: string
  /**
   * The form to store and show: an email address without its display name,
   * a phone number in canonical form, any other value trimmed.
   */
  plain: string
  /** False when the input can't be a value of this format. */
  valid: boolean
}

/** The longest email address accepted (the SMTP path limit). */
export const CHANNEL_EMAIL_MAX_LENGTH = 254

// One bare address with a dotted domain and nothing a mail header reads as a
// list, a display name or a second header: core's `isPlainEmailAddress` rule.
const EMAIL_PART = '[^\\s\\p{Cc}@,;:<>()\\[\\]"\\\\]+'
const PLAIN_EMAIL = new RegExp(`^${EMAIL_PART}@${EMAIL_PART}\\.${EMAIL_PART}$`, 'u')

function normalizeEmail(raw: string): NormalizedChannelValue {
  let v = raw.trim()
  // Strip a display-name wrapper ("Jane Doe <jane@example.com>").
  const angled = v.match(/<([^<>]*)>\s*$/)
  if (angled) v = angled[1]!.trim()
  if (v.toLowerCase().startsWith('mailto:')) v = v.slice(7)
  const normalized = v.toLowerCase()
  // The length check runs first so the pattern never sees a long input.
  const valid = normalized.length <= CHANNEL_EMAIL_MAX_LENGTH && PLAIN_EMAIL.test(normalized)
  return { normalized, plain: v, valid }
}

// Digits plus an optional leading +. Length bounds follow E.164 (7–15
// digits), so a valid number's canonical form is at most 16 characters; no
// libphonenumber-style regional parsing in v1.
function normalizePhone(raw: string): NormalizedChannelValue {
  const trimmed = raw.trim()
  const digits = trimmed.replace(/\D/g, '')
  const normalized = (trimmed.startsWith('+') ? '+' : '') + digits
  return { normalized, plain: normalized, valid: digits.length >= 7 && digits.length <= 15 }
}

function normalizeUrl(raw: string): NormalizedChannelValue {
  const plain = raw.trim()
  let v = plain
  if (v !== '' && !/^[a-z][a-z0-9+.-]*:\/\//i.test(v)) v = `https://${v}`
  try {
    const url = new URL(v)
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      return { normalized: v, plain, valid: false }
    }
    const valid = url.hostname === 'localhost' || url.hostname.includes('.')
    return { normalized: url.href, plain, valid }
  } catch {
    return { normalized: v, plain, valid: false }
  }
}

function normalizeHandle(raw: string): NormalizedChannelValue {
  const plain = raw.trim()
  let v = plain
  if (v.startsWith('@')) v = v.slice(1)
  v = v.toLowerCase()
  return { normalized: v, plain, valid: v.length > 0 && !/\s/.test(v) }
}

function normalizeFreeform(raw: string): NormalizedChannelValue {
  const v = raw.trim()
  return { normalized: v, plain: v, valid: v.length > 0 }
}

export function normalizeChannelValue(format: ChannelValueFormat, raw: string): NormalizedChannelValue {
  switch (format) {
    case 'email':
      return normalizeEmail(raw)
    case 'phone':
      return normalizePhone(raw)
    case 'url':
      return normalizeUrl(raw)
    case 'handle':
      return normalizeHandle(raw)
    case 'freeform':
      return normalizeFreeform(raw)
  }
}

// Stable identity of an address independent of the crm_channels row — stored
// on consent events so the compliance trail survives channel erasure.
export function channelFingerprint(type: string, normalized: string): string {
  return createHash('sha256').update(`${type}:${normalized}`).digest('hex')
}
