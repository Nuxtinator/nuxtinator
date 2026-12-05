// The feedback widget runs on other sites: it submits feedback and trades its
// sign-in code for a token from there. `/api/v1/feedback/authorize` is left
// out, since it acts on the session from this site's own connect page.
import { registerCrossOriginWrite } from '#core/server/utils/cross-origin-registry'

export default defineNitroPlugin(() => {
  registerCrossOriginWrite('/api/v1/feedback', '/api/v1/feedback/token')
})
