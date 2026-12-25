// The emailed email-change link sends a signed-out browser to sign in first.
// It is a server route, so going back to it after sign-in takes a full page load.
const EMAIL_CHANGE_LINK = '/api/auth/verify-email-change?'

export function isServerSignInRedirect(path: string): boolean {
  return path.startsWith(EMAIL_CHANGE_LINK)
}

const MAX_REDIRECT_LENGTH = 4000

// `value` as a normalised path on this site, or null when it leads elsewhere,
// holds control characters or is too long.
export function sameSitePath(value: unknown): string | null {
  if (typeof value !== 'string' || !value.startsWith('/') || /\p{Cc}/u.test(value)) return null
  let url: URL
  try {
    url = new URL(value, 'http://local')
  } catch {
    return null
  }
  const path = `${url.pathname}${url.search}${url.hash}`
  if (url.origin !== 'http://local' || path.startsWith('//') || path.length > MAX_REDIRECT_LENGTH) return null
  return path
}
