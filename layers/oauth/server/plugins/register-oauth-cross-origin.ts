// OAuth clients, browser-based ones included, register themselves and trade
// codes and refresh tokens from their own origin.
import { registerCrossOriginWrite } from '#core/server/utils/cross-origin-registry'

export default defineNitroPlugin(() => {
  registerCrossOriginWrite('/oauth/token', '/oauth/register')
})
