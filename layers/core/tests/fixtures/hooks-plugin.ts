// Nitro plugin added to the core test build by global-setup.ts: records the
// account hooks core fires as `activity_logs` rows, so tests can see them.
import { defineNitroPlugin } from 'nitropack/runtime'
import { logEvent } from '#core/server/utils/activity-logger'

export default defineNitroPlugin((nitroApp) => {
  for (const hook of ['user.password.reset', 'user.sessions.revoked'] as const) {
    nitroApp.hooks.hook(hook, async ({ userId }) => {
      await logEvent({ eventType: 'TEST_CORE_HOOK', userId, metadata: { hook } })
    })
  }
})
