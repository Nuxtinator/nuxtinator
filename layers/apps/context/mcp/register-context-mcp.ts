// Registers the context layer's MCP tools with the MCP-layer registry. Added by
// modules/context-mcp.ts only when the MCP layer is loaded.
//
// Re-registers the context permissions first: the registry only accepts scopes
// already in the runtime permission registry, and Nitro plugin order doesn't
// guarantee `register-context.ts` ran before this. registerPermissions is
// idempotent.
import { getRegistry, type McpToolDef } from '#mcp-layer'
import { registerPermissions } from '#core/server/utils/permissions-registry'
import { contextMcpTools } from './context-tools'
import {
  CONTEXT_PERMISSIONS,
  CONTEXT_PERMISSION_META
} from '../app/utils/permissions'

export default defineNitroPlugin(() => {
  registerPermissions(CONTEXT_PERMISSIONS, CONTEXT_PERMISSION_META)

  const registry = getRegistry()
  for (const tool of contextMcpTools) {
    registry.register(tool as McpToolDef<unknown, unknown>)
  }
})
