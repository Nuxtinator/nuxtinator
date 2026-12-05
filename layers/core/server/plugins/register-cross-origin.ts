// Mail providers post their webhooks from their own servers.
import { registerCrossOriginWrite } from '../utils/cross-origin-registry'

export default defineNitroPlugin(() => {
  registerCrossOriginWrite('/api/mail/webhooks/**')
})
