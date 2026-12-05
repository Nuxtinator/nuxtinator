// A password reset and "sign out everywhere" disconnect every app connected
// to the account: its tokens stop working, a refresh is refused, and its
// consents are revoked in every org the user belongs to, so the next
// authorize request asks again. Other accounts keep their connections.
import { describe, it, expect, afterEach } from 'vitest'
import { $fetch, fetch } from '@nuxt/test-utils/e2e'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import {
  getHostAdminDb,
  cleanupContextTestData,
  cleanupTestOauthClients,
  createContextUser,
  createContextOrg,
  addTestMembership,
  createTestSession,
  createTestOauthClient,
  createTestOauthToken,
  getOauthResource,
  getAuthHeaders,
  bearer,
  type TestUser
} from '../helpers'

const sql = getHostAdminDb()
const REDIRECT_URI = 'http://127.0.0.1:8976/callback'
const SCOPE = 'context.read'

async function connectedAccount() {
  const user = await createContextUser(sql)
  const orgA = await createContextOrg(sql)
  const orgB = await createContextOrg(sql)
  await addTestMembership(sql, { user_id: user.id, org_id: orgA.id, roles: ['admin'] })
  await addTestMembership(sql, { user_id: user.id, org_id: orgB.id, roles: ['admin'] })
  const resource = await getOauthResource()

  // One connected app per org: a consent, and a live token family behind it.
  const apps = []
  for (const org of [orgA, orgB]) {
    const clientId = await createTestOauthClient(sql, { scopes: [SCOPE, 'offline_access'], redirectUri: REDIRECT_URI })
    await sql`
      INSERT INTO oauth_consents (client_id, user_id, resource, scope, org_id)
      VALUES (${clientId}, ${user.id}, ${resource}, ${SCOPE}, ${org.id})
    `
    const token = await createTestOauthToken(sql, user, [SCOPE, 'offline_access'], { clientId, refresh: true })
    apps.push({ org, clientId, ...token })
  }
  return { user, resource, apps }
}

async function state(user: TestUser) {
  const [families, access, refresh, consents] = await Promise.all([
    sql<{ revoked: boolean, revoked_reason: string | null }[]>`SELECT revoked, revoked_reason FROM oauth_token_families WHERE user_id = ${user.id}`,
    sql<{ revoked: boolean }[]>`SELECT revoked FROM oauth_access_tokens WHERE user_id = ${user.id}`,
    sql<{ revoked: boolean }[]>`SELECT revoked FROM oauth_refresh_tokens WHERE user_id = ${user.id}`,
    sql<{ revoked: boolean }[]>`SELECT revoked FROM oauth_consents WHERE user_id = ${user.id}`
  ])
  return {
    families: families.map(f => f.revoked),
    reasons: [...new Set(families.map(f => f.revoked_reason))],
    access: access.map(t => t.revoked),
    refresh: refresh.map(t => t.revoked),
    consents: consents.map(c => c.revoked)
  }
}

// Where an authorize request for the app lands: its callback (a code issued
// silently) or the consent screen.
async function authorize(user: TestUser, app: { clientId: string, org: { slug: string } }, resource: string): Promise<string> {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: app.clientId,
    redirect_uri: REDIRECT_URI,
    scope: SCOPE,
    state: 'disconnect-state',
    code_challenge: createHash('sha256').update(randomBytes(32).toString('base64url')).digest('base64url'),
    code_challenge_method: 'S256',
    resource
  })
  const res = await fetch(`/oauth/authorize?${params}`, {
    redirect: 'manual',
    headers: { cookie: `${getAuthHeaders(user).headers.cookie}; active-org-slug=${app.org.slug}` }
  })
  expect(res.status).toBe(302)
  return res.headers.get('location') ?? ''
}

async function refreshStatus(app: { clientId: string, refreshToken: string | null }, resource: string) {
  const res = await fetch('/oauth/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: app.refreshToken!, client_id: app.clientId, resource }).toString()
  })
  return { status: res.status, body: await res.json() as { error?: string } }
}

async function expectDisconnected(account: Awaited<ReturnType<typeof connectedAccount>>, reason: string) {
  expect(await state(account.user)).toEqual({
    families: [true, true],
    reasons: [reason],
    access: [true, true],
    refresh: [true, true],
    consents: [true, true]
  })
  for (const app of account.apps) {
    expect((await fetch('/api/context/templates', bearer(app.token, { 'x-active-org': app.org.slug }))).status).toBe(401)
    expect(await refreshStatus(app, account.resource)).toMatchObject({ status: 400, body: { error: 'invalid_grant' } })
    expect(await authorize(account.user, app, account.resource)).toContain('/oauth/consent?request_id=')
  }
}

describe('OAuth disconnect on account recovery', () => {
  afterEach(async () => {
    await cleanupTestOauthClients(sql)
    await cleanupContextTestData(sql)
  })

  it('before any recovery, a connected app\'s token works and it re-authorizes without the consent screen', async () => {
    const account = await connectedAccount()
    for (const app of account.apps) {
      expect((await fetch('/api/context/templates', bearer(app.token, { 'x-active-org': app.org.slug }))).status).toBe(200)
      const location = await authorize(account.user, app, account.resource)
      expect(location.startsWith(`${REDIRECT_URI}?`), location).toBe(true)
    }
  })

  it('"sign out everywhere" disconnects every connected app in every org, and nobody else\'s', async () => {
    const account = await connectedAccount()
    const bystander = await connectedAccount()
    const session = await createTestSession(sql, account.user)

    await $fetch('/api/auth/sessions', { method: 'DELETE', ...session.auth })

    await expectDisconnected(account, 'sessions_revoked')
    expect(await state(bystander.user)).toMatchObject({ families: [false, false], access: [false, false], refresh: [false, false], consents: [false, false] })
    const theirs = bystander.apps[0]!
    expect((await fetch('/api/context/templates', bearer(theirs.token, { 'x-active-org': theirs.org.slug }))).status).toBe(200)

    const [logged] = await sql<{ metadata: Record<string, unknown> }[]>`
      SELECT metadata FROM activity_logs WHERE event_type = 'oauth.consent_revoked' AND user_id = ${account.user.id}
    `
    expect(logged!.metadata).toMatchObject({ reason: 'sessions_revoked', consents_revoked: 2, families_revoked: 2 })
  })

  it('"sign out everywhere" reaches a connected app in a suspended org', async () => {
    const account = await connectedAccount()
    await sql`UPDATE orgs SET suspended_at = now() WHERE id = ${account.apps[1]!.org.id}`
    const session = await createTestSession(sql, account.user)

    await $fetch('/api/auth/sessions', { method: 'DELETE', ...session.auth })

    expect(await state(account.user)).toMatchObject({ families: [true, true], consents: [true, true] })
    // Lifting the suspension brings no consent back: the app has to ask again.
    await sql`UPDATE orgs SET suspended_at = NULL WHERE id = ${account.apps[1]!.org.id}`
    expect(await authorize(account.user, account.apps[1]!, account.resource)).toContain('/oauth/consent?request_id=')
  })

  it('a password reset disconnects every connected app in every org', async () => {
    const account = await connectedAccount()
    const token = randomUUID()
    await sql`
      INSERT INTO password_reset_requests (user_id, token, expires, used)
      VALUES (${account.user.id}, ${token}, ${new Date(Date.now() + 60 * 60 * 1000).toISOString()}, false)
    `

    await $fetch('/api/auth/reset-password', { method: 'POST', body: { token, password: 'new-passw0rd!', confirmPassword: 'new-passw0rd!' } })

    await expectDisconnected(account, 'password_reset')
  })
})
