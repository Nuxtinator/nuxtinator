// Registers the helpinator MCP tools with the MCP-layer registry. Added by
// modules/helpinator-mcp.ts only when the MCP layer is loaded.
//
// Re-registers the helpinator permissions first: the registry only accepts
// scopes already in the runtime permission registry, and Nitro plugin order
// doesn't guarantee register-helpinator.ts ran before this.
import { getRegistry, type McpToolDef } from '#mcp-layer'
import { registerPermissions } from '#core/server/utils/permissions-registry'
import { HELPINATOR_PERMISSIONS, HELPINATOR_PERMISSION_META } from '../app/utils/permissions'
import { helpinatorMcpTools } from './helpinator-tools'

export default defineNitroPlugin(() => {
  registerPermissions(HELPINATOR_PERMISSIONS, HELPINATOR_PERMISSION_META)

  const registry = getRegistry()
  for (const tool of helpinatorMcpTools) {
    registry.register(tool as McpToolDef<unknown, unknown>)
  }
})
