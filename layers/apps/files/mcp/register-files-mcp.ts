// Registers the files layer's MCP tools with the MCP-layer registry. Added by
// modules/files-mcp.ts only when the MCP layer is loaded.
//
// Re-registers the files permissions first: the registry only accepts scopes
// already in the runtime permission registry, and Nitro plugin order doesn't
// guarantee `register-files.ts` ran before this. registerPermissions is
// idempotent.
import { getRegistry, type McpToolDef } from '#mcp-layer'
import { registerPermissions } from '#core/server/utils/permissions-registry'
import { filesMcpTools } from './files-tools'
import { FILES_PERMISSIONS, FILES_PERMISSION_META } from '../app/utils/permissions'

export default defineNitroPlugin(() => {
  registerPermissions(FILES_PERMISSIONS, FILES_PERMISSION_META)

  const registry = getRegistry()
  for (const tool of filesMcpTools) {
    registry.register(tool as McpToolDef<unknown, unknown>)
  }
})
