// The MCP tools in mcp/ are registered only when the MCP layer is loaded
// (modules/messages-mcp.ts).
import { fileURLToPath } from 'node:url'

export default defineNuxtConfig({
  modules: [
    fileURLToPath(new URL('./modules/messages-mcp.ts', import.meta.url))
  ]
})
