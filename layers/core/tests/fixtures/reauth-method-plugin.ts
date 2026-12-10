// Nitro plugin added to the core test build by global-setup.ts: a step-up
// method offered only to accounts without a password, and one whose check fails.
import { defineNitroPlugin } from 'nitropack/runtime'
import { db } from '#core/server/utils/database'
import { registerReauthMethod } from '#core/server/utils/reauth-method-registry'

export default defineNitroPlugin(() => {
  registerReauthMethod({
    id: 'test-core-email',
    label: 'Email me a link',
    icon: 'i-lucide-mail',
    available: async (userId) => {
      const row = await db.selectFrom('users').select('password').where('id', '=', userId).executeTakeFirst()
      return !!row && row.password === null
    },
    start: async (_event, { redirect }) => ({ message: `Sent, back to ${redirect}` })
  })
  registerReauthMethod({
    id: 'test-core-broken',
    label: 'Broken',
    icon: 'i-lucide-x',
    available: async () => { throw new Error('not configured') },
    start: async () => ({ message: 'unreachable' })
  })
})
