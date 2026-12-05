// Apple answers a sign-in with a form post from appleid.apple.com.
import { registerCrossOriginWrite } from '#core/server/utils/cross-origin-registry'

export default defineNitroPlugin(() => {
  registerCrossOriginWrite('/api/social-auth/apple/callback')
})
