// Nitro plugin added to the test build by global-setup.ts: makes the apps this
// suite uses, which default to off, available to orgs on this test server only.
import { defineNitroPlugin } from 'nitropack/runtime'
import { configureApp } from '#core/server/utils/app-registry'

export default defineNitroPlugin(() => {
  configureApp('helpinator', { defaultStatus: 'available' })
  configureApp('inbox', { defaultStatus: 'available' })
})
