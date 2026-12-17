// Nitro plugin added to the test build by global-setup.ts: turns on, for every
// org on this test server only, the apps whose MCP tools the suite lists and
// whose layers default them to off.
import { defineNitroPlugin } from 'nitropack/runtime'
import { configureApp } from '#core/server/utils/app-registry'

export default defineNitroPlugin(() => {
  configureApp('messages', { defaultStatus: 'default' })
  configureApp('feedback', { defaultStatus: 'default' })
})
