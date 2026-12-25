// Registers the feedback layer's MCP tools with the MCP-layer registry. Added by
// modules/feedback-mcp.ts only when the MCP layer is loaded.
//
// Re-registers the feedback permissions first: the registry only accepts scopes
// already in the runtime permission registry, and Nitro plugin order doesn't
// guarantee `register-feedback.ts` ran before this. registerPermissions is
// idempotent.
import { getRegistry, type McpToolDef } from '#mcp-layer'
import { registerPermissions } from '#core/server/utils/permissions-registry'
import { feedbackMcpTools } from './feedback-tools'
import { FEEDBACK_PERMISSIONS, FEEDBACK_PERMISSION_META } from '../app/utils/permissions'

export default defineNitroPlugin(() => {
  registerPermissions(FEEDBACK_PERMISSIONS, FEEDBACK_PERMISSION_META)

  const registry = getRegistry()
  for (const tool of feedbackMcpTools) {
    registry.register(tool as McpToolDef<unknown, unknown>)
  }
})
