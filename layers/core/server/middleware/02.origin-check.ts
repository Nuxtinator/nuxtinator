// Refuses a state-changing request that a browser reports as coming from
// another origin: riding the session cookie, it would act as the signed-in
// user. Requests with neither header (servers, native apps) pass, and so do
// bearer-token requests and the paths in cross-origin-registry.ts.
import { acceptsCrossOriginWrite } from '../utils/cross-origin-registry'
import { getSiteUrl } from '../utils/site-url'

const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])

export default defineEventHandler((event) => {
  if (READ_METHODS.has(event.method)) return
  if (/^bearer /i.test(getHeader(event, 'authorization') || '')) return
  if (acceptsCrossOriginWrite(event.path.split('?')[0]!)) return

  // Sec-Fetch-Site is the browser's own verdict. Browsers that don't send it
  // (older ones, or over plain http off localhost) still send Origin.
  const fetchSite = getHeader(event, 'sec-fetch-site')
  if (fetchSite) {
    if (fetchSite === 'same-origin' || fetchSite === 'none') return
  } else {
    const origin = getHeader(event, 'origin')
    if (!origin || origin === new URL(getSiteUrl()).origin) return
  }
  throw createError({ statusCode: 403, statusMessage: 'Cross-origin request refused' })
})
