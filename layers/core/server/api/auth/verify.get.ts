import { sameSitePath } from '#core/app/utils/sign-in-redirect'
import { withQueryParams } from '../../utils/account-path'

export default defineEventHandler(async (event) => {
  const query = getQuery(event)
  const token = query.token
  const redirect = sameSitePath(query.redirect)
  const loginPath = (verified: string) => withQueryParams('/login', { verified, ...(redirect && { redirect }) })

  if (!token || typeof token !== 'string') {
    throw createError({ statusCode: 400, statusMessage: 'Verification token is required' })
  }

  // Find user with this token
  const user = await db
    .selectFrom('users')
    .select(['id', 'verified', 'token_expires_at'])
    .where('token_key', '=', token)
    .executeTakeFirst()

  if (!user) {
    throw createError({ statusCode: 404, statusMessage: 'Invalid verification token' })
  }

  if (user.verified) {
    // Already verified, redirect to login with message
    return sendRedirect(event, loginPath('already'))
  }

  const expires = user.token_expires_at ? new Date(user.token_expires_at) : null
  if (expires && expires.getTime() <= Date.now()) {
    return sendRedirect(event, loginPath('expired'))
  }

  // The account is verified when this browser signs in with its password.
  setVerifyProof(event, token)

  // Redirect to login with success message
  return sendRedirect(event, loginPath('success'))
})
