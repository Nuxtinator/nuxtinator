// The emailed email-change link sends a signed-out browser to sign in first.
// It is a server route, so going back to it after sign-in takes a full page load.
const EMAIL_CHANGE_LINK = '/api/auth/verify-email-change?'

export function isServerSignInRedirect(path: string): boolean {
  return path.startsWith(EMAIL_CHANGE_LINK)
}
