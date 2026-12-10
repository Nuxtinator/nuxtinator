import { db } from '../../../utils/database'
import { listSignInMethods } from '../../../utils/auth-provider-registry'
import { listReauthMethods } from '../../../utils/reauth-method-registry'

// The current user's sign-in methods (password + linked providers), and the
// other ways they can confirm it's them in the step-up prompt.
export default defineEventHandler(async (event) => {
  const user = requireAuth(event)
  const row = await db.selectFrom('users').select('password').where('id', '=', user.userId).executeTakeFirst()
  if (!row) throw createError({ statusCode: 404, statusMessage: 'User not found' })
  const [methods, reauth] = await Promise.all([
    listSignInMethods(user.userId, row.password !== null),
    listReauthMethods(user.userId)
  ])
  return { ...methods, reauth }
})
