// Requests against the tenancy project's own server, for tests that need what
// only its build has (tests/fixtures). `$fetch` and `fetch` from
// @nuxt/test-utils reach whichever project's server was exposed last when
// several projects run together.
import { inject } from 'vitest'
import { $fetch as ofetch, type FetchOptions } from 'ofetch'

export function tenancyApi<T = unknown>(path: string, opts: FetchOptions<'json'> = {}): Promise<T> {
  return ofetch<T>(path, { baseURL: inject('tenancyUrl'), ...opts } as FetchOptions<'json'>) as Promise<T>
}

export function tenancyFetch(path: string, init?: RequestInit): Promise<Response> {
  return fetch(new URL(path, inject('tenancyUrl')), init)
}
