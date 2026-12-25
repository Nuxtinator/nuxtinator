// Registers the messages layer's MCP tools with the MCP-layer registry. Added by
// modules/messages-mcp.ts only when the MCP layer is loaded.
//
// Re-registers the messages permissions first: the registry only accepts scopes
// already in the runtime permission registry, and Nitro plugin order doesn't
// guarantee `register-messages.ts` ran before this. registerPermissions is
// idempotent.
import { getRegistry, type McpToolDef } from '#mcp-layer'
import { registerPermissions } from '#core/server/utils/permissions-registry'
import { messagesMcpTools } from './messages-tools'
import {
  MESSAGES_PERMISSIONS,
  MESSAGES_PERMISSION_META
} from '../app/utils/permissions'

export default defineNitroPlugin(() => {
  registerPermissions(MESSAGES_PERMISSIONS, MESSAGES_PERMISSION_META)

  const registry = getRegistry()
  for (const tool of messagesMcpTools) {
    // The array's element type is a union of McpToolDef<I_n, O_n> across the
    // tools' input/output schemas; `register<I, O>` can't unify across the
    // union, so we pass each tool through a wide McpToolDef cast.
    registry.register(tool as McpToolDef<unknown, unknown>)
  }
})
