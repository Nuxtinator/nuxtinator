// Paths that take state-changing requests from other origins: provider
// webhooks, the APIs of widgets embedded in other sites, OAuth and MCP
// clients, an identity provider's form post. The origin check
// (server/middleware/02.origin-check.ts) lets them through; every other write
// must come from this site's own pages. A layer registers its own from a
// Nitro plugin:
//
//   registerCrossOriginWrite('/api/hooks/billing', '/api/v1/widget/**')
//
// A pattern names one path, or everything under it when it ends in `/**`.
// Register only routes that don't act on the session cookie alone.

const _paths = new Set<string>()
const _prefixes: string[] = []

export function registerCrossOriginWrite(...patterns: string[]): void {
  for (const pattern of patterns) {
    if (!pattern.startsWith('/')) throw new Error(`[cross-origin-registry] "${pattern}" must start with "/"`)
    if (pattern.endsWith('/**')) _prefixes.push(pattern.slice(0, -2))
    else _paths.add(pattern)
  }
}

// `path` is the request path without its query string. One trailing slash is
// ignored, as the router ignores it.
export function acceptsCrossOriginWrite(path: string): boolean {
  return _paths.has(path.replace(/(?<=.)\/$/, '')) || _prefixes.some(prefix => path.startsWith(prefix))
}
