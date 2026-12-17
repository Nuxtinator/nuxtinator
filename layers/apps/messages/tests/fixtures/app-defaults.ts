// Nitro plugin added to the test build by global-setup.ts: turns messages on
// for every org on this test server only, since its layer defaults it to off.
import { defineNitroPlugin } from 'nitropack/runtime'
import { configureApp } from '#core/server/utils/app-registry'

export default defineNitroPlugin(() => {
  configureApp('messages', { defaultStatus: 'default' })
})
