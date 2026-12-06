// GET /api/test-tenancy-framed/:how, a route a host means to be embedded
// elsewhere. `handler` sets its own framing rule here; `rule` gets it from the
// route rule in global-setup.ts; anything else sets none.
import { defineEventHandler, getRouterParam, setResponseHeader } from 'h3'

export default defineEventHandler((event) => {
  if (getRouterParam(event, 'how') === 'handler') {
    setResponseHeader(event, 'Content-Security-Policy', 'frame-ancestors https://embedder.example')
  }
  return { ok: true }
})
