// Account emails are stored lowercased and looked up with `lower(email)`, so
// an address matches however its letters are cased.
export function normalizeEmail(value: unknown): string {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

const ADDRESS_PART = '[^\\s\\p{Cc}@,;:<>()\\[\\]"\\\\]+'
const PLAIN_ADDRESS = new RegExp(`^${ADDRESS_PART}@${ADDRESS_PART}\\.${ADDRESS_PART}$`, 'u')

// True for exactly one bare address: nothing a mail header would read as a
// list, a display name, a comment or a second header.
export function isPlainEmailAddress(value: string): boolean {
  return value.length <= 254 && PLAIN_ADDRESS.test(value)
}
