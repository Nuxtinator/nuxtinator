// Nitro plugin added to the core test build by global-setup.ts: a step-up
// method offered only to accounts without a password.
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
})
