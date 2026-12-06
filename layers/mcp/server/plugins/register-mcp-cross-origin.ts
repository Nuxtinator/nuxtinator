// MCP clients call the endpoint from their own origin; it validates the
// Origin header itself (utils/mcp-origin.ts) and requires a bearer token.
import { registerCrossOriginWrite } from '#core/server/utils/cross-origin-registry'

export default defineNitroPlugin(() => {
  registerCrossOriginWrite('/mcp')
})
