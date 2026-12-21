// Transport to Tinfoil's confidential inference. Every request goes through the
// SDK's `RouterHTTPClient`: it verifies the router enclave's attestation before
// it is returned and binds each request to the attested key (a pinned TLS
// connection on Node and Bun), so only the verified enclave can read prompts,
// images or audio. A failed verification refuses the request rather than
// falling back to plain HTTPS.
//
// One client per process, held on a global symbol (Nitro may load this module
// more than once). The client verifies again by itself when its verification
// expires or is rejected; a client that fails to start is dropped and retried.
import { createError } from 'h3'
import { AttestationError, RouterHTTPClient } from 'tinfoil'

const STATE_KEY = Symbol.for('nuxtinator.ai.tinfoil-client')

function getClient(): Promise<RouterHTTPClient> {
  const g = globalThis as Record<symbol, unknown>
  if (!g[STATE_KEY]) {
    // Scopes Tinfoil's prompt cache to this deployment; the SDK uses a random
    // per-process secret when it is unset.
    const created = RouterHTTPClient.create({ userCacheSecret: process.env.TINFOIL_USER_CACHE_SECRET })
    created.catch(() => {
      if (g[STATE_KEY] === created) delete g[STATE_KEY]
    })
    g[STATE_KEY] = created
  }
  return g[STATE_KEY] as Promise<RouterHTTPClient>
}

function attestationFailed(err: unknown): never {
  console.error('[ai] Tinfoil attestation failed:', (err as Error)?.message ?? err)
  throw createError({ statusCode: 502, statusMessage: 'Could not verify the Tinfoil enclave. Try again in a moment.' })
}

// Fetch `path` (e.g. '/v1/chat/completions') on the attested enclave. Network
// and attestation failures surface as 502 so the caller's retry policy applies.
export async function tinfoilFetch(apiKey: string, path: string, init: RequestInit): Promise<Response> {
  let client: RouterHTTPClient
  try {
    client = await getClient()
  } catch (err) {
    attestationFailed(err)
  }
  const headers = new Headers(init.headers)
  headers.set('Authorization', `Bearer ${apiKey}`)
  try {
    return await client.fetch(new URL(path.replace(/^\/+/, ''), client.baseURL), { ...init, headers })
  } catch (err) {
    if (err instanceof AttestationError) attestationFailed(err)
    console.error('[ai] Tinfoil request failed:', (err as Error)?.message ?? err)
    throw createError({ statusCode: 502, statusMessage: 'AI request failed to reach the provider. Try again in a moment.' })
  }
}
