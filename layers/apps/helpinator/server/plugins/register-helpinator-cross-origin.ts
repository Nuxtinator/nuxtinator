// The chat widget runs on other sites and writes through the public widget
// API, which checks each widget's allowed origins itself.
import { registerCrossOriginWrite } from '#core/server/utils/cross-origin-registry'

export default defineNitroPlugin(() => {
  registerCrossOriginWrite('/api/v1/helpinator/**')
})
