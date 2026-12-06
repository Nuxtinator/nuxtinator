// Contact forms on an org's own site post to the intake endpoint, which is
// authorized by the org's API key.
import { registerCrossOriginWrite } from '#core/server/utils/cross-origin-registry'

export default defineNitroPlugin(() => {
  registerCrossOriginWrite('/api/inbox/contact')
})
