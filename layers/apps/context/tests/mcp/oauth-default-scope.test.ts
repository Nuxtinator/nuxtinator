// An authorize request naming no permission scope (none, or only
// offline_access as ChatGPT sends) defaults to the client's cap instead of
// failing with invalid_scope.
import { describe, it, expect, afterEach } from 'vitest'
import { url as nuxtUrl } from '@nuxt/test-utils/e2e'
import { createHash, randomBytes } from 'node:crypto'
import {
  getHostAdminDb,
  cleanupContextTestData,
  createContextUser,
  createContextOrg,
  addTestMembership,
  getAuthHeaders
} from '../helpers'

const sql = getHostAdminDb()
const REDIRECT_URI = 'https://chatgpt.com/connector_platform_oauth_redirect'

describe('OAuth authorize without a permission scope', () => {
  afterEach(async () => {
    await cleanupContextTestData(sql)
    await sql`DELETE FROM oauth_clients WHERE client_name LIKE 'test-context default-scope %'`
  })

  it.each([
    ['no scope', null],
    ['only offline_access', 'offline_access']
  ])('reaches consent with the advertised scopes the user holds (%s)', async (_label, scope) => {
    const reg = await fetch(nuxtUrl('/oauth/register'), {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        client_name: `test-context default-scope ${randomBytes(4).toString('hex')}`,
        redirect_uris: [REDIRECT_URI]
      })
    })
    const { client_id: clientId } = await reg.json() as { client_id: string }

    const user = await createContextUser(sql)
    const org = await createContextOrg(sql)
    await addTestMembership(sql, { user_id: user.id, org_id: org.id, roles: ['admin'] })

    const meta = await (await fetch(nuxtUrl('/.well-known/oauth-protected-resource'))).json() as { resource: string }
    const verifier = randomBytes(32).toString('base64url')
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      redirect_uri: REDIRECT_URI,
      state: 'chatgpt-state',
      code_challenge: createHash('sha256').update(verifier).digest('base64url'),
      code_challenge_method: 'S256',
      resource: meta.resource
    })
    if (scope) params.set('scope', scope)
    const res = await fetch(nuxtUrl(`/oauth/authorize?${params}`), {
      redirect: 'manual',
      headers: { cookie: `${getAuthHeaders(user).headers.cookie}; active-org-slug=${org.slug}` }
    })
    const location = res.headers.get('location') ?? ''
    expect(res.status, location).toBe(302)
    expect(location).toContain('/oauth/consent?request_id=')

    const requestId = new URL(location, nuxtUrl('/')).searchParams.get('request_id')
    const [pending] = await sql<{ scope: string }[]>`SELECT scope FROM oauth_pending_requests WHERE id = ${requestId}`
    const scopes = pending!.scope.split(' ')
    expect(scopes).toContain('context.read')
    expect(scopes).toContain('offline_access')
  })
})
