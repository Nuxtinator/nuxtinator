// Default security headers: no MIME sniffing, no framing by any site, and
// HTTPS only once the site URL is https. A route that sets one of these
// itself, in a `routeRules` header or in its handler, keeps its own value;
// that is how a page meant to be embedded allows it.
export default defineEventHandler((event) => {
  const defaults: Record<string, string> = {
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': 'frame-ancestors \'none\''
  }
  const siteUrl = (useRuntimeConfig(event).public as { siteUrl?: string }).siteUrl
  if (typeof siteUrl === 'string' && siteUrl.startsWith('https://')) {
    defaults['Strict-Transport-Security'] = 'max-age=31536000'
  }
  for (const [name, value] of Object.entries(defaults)) {
    if (!getResponseHeader(event, name)) setResponseHeader(event, name, value)
  }
})
