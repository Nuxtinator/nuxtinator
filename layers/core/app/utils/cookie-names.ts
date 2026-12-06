// Browsers scope cookies by hostname, not port, so apps sharing a host (e.g.
// several dev servers on localhost) need distinct names: NUXT_PUBLIC_COOKIE_PREFIX.
export function cookieName(name: string): string {
  return `${useRuntimeConfig().public.cookiePrefix || ''}${name}`
}

// Options for a prefixed cookie the client writes or clears: a `__Host-` prefix
// needs Path=/ and Secure, except on the dev server, which runs over http.
export function prefixedCookieOptions() {
  return { path: '/', secure: !import.meta.dev }
}
