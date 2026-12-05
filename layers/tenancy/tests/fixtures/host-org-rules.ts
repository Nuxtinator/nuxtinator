// Nitro plugin added to the tenancy test build by global-setup.ts. It plays a
// host app: its own rules for org slugs and names, and an `org.updated`
// listener that writes each payload to the activity log for tests to read.
import { defineNitroPlugin } from 'nitropack/runtime'
import { registerOrgNameRule, registerOrgSlugRule } from '#core/server/utils/org-rules-registry'
import { logEvent } from '#core/server/utils/activity-logger'

export default defineNitroPlugin((nitroApp) => {
  registerOrgSlugRule(slug => slug.startsWith('test-tenancy-blocked') ? 'That address is not available.' : null)
  registerOrgNameRule(async name => name.includes('test-tenancy-blocked') ? 'That name is not available.' : null)

  nitroApp.hooks.hook('org.updated', async (p) => {
    await logEvent({ eventType: 'test_tenancy_org_updated', metadata: p })
  })
})
