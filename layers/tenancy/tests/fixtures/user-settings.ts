// Nitro plugin added to the tenancy test build by global-setup.ts: one user
// setting that follows the user into every org and one kept per org.
import { defineNitroPlugin } from 'nitropack/runtime'
import { registerUserSetting } from '#core/server/utils/settings-registry'

export default defineNitroPlugin(() => {
  registerUserSetting<string>({
    namespace: 'test-tenancy',
    key: 'theme',
    default: 'light',
    parse: v => typeof v === 'string' && v.trim().toLowerCase() === 'dark' ? 'dark' : 'light'
  })
  registerUserSetting<string[]>({
    namespace: 'test-tenancy',
    key: 'pins',
    default: [],
    perOrg: true,
    parse: (v) => {
      if (!Array.isArray(v)) throw new Error('Pins must be a list')
      return v.filter((p): p is string => typeof p === 'string').slice(0, 3)
    }
  })
})
