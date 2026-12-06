// The consent screen names where the approved access goes: the host of the
// request's redirect address, beside the name the client chose for itself. A
// client that registered itself and sends the access anywhere but this
// device also gets a line of caution.
import { describe, it, expect, afterEach } from 'vitest'
import { fetch } from '@nuxt/test-utils/e2e'
import { createHash, randomBytes } from 'node:crypto'
import {
  getHostAdminDb,
  cleanupContextTestData,
  cleanupTestOauthClients,
  createContextUser,
  createContextOrg,
  addTestMembership,
  createTestOauthClient,
  getOauthResource,
  getAuthHeaders
} from '../helpers'

const sql = getHostAdminDb()
const SCOPE = 'context.read'
const NAME_PREFIX = 'test-context destination'

// Registration is rate-limited per address, so each one comes from its own.
async function registerDynamic(name: string, redirectUri: string): Promise<string> {
  const address = `2001:db8::${randomBytes(2).toString('hex')}:${randomBytes(2).toString('hex')}`
  const res = await fetch('/oauth/register', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-forwarded-for': address },
    body: JSON.stringify({ client_name: `${NAME_PREFIX} ${name}`, redirect_uris: [redirectUri], scope: SCOPE })
  })
  expect(res.status).toBeLessThan(300)
  return (await res.json() as { client_id: string }).client_id
}

// Starts an authorization as a signed-in member and returns the consent page.
async function consentPage(clientId: string, redirectUri: string): Promise<string> {
  const user = await createContextUser(sql)
  const org = await createContextOrg(sql)
  await addTestMembership(sql, { user_id: user.id, org_id: org.id, roles: ['admin'] })
  const cookie = `${getAuthHeaders(user).headers.cookie}; active-org-slug=${org.slug}`
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: SCOPE,
    state: 'destination-state',
    code_challenge: createHash('sha256').update(randomBytes(32).toString('base64url')).digest('base64url'),
    code_challenge_method: 'S256',
    resource: await getOauthResource()
  })
  const started = await fetch(`/oauth/authorize?${params}`, { redirect: 'manual', headers: { cookie } })
  const location = started.headers.get('location') ?? ''
  expect(location).toContain('/oauth/consent?request_id=')
  const consentCookie = (started.headers.get('set-cookie') ?? '').split(';')[0]
  const page = await fetch(location, { headers: { cookie: `${cookie}; ${consentCookie}` } })
  expect(page.status).toBe(200)
  return await page.text()
}

const CAUTION = 'Anyone can register an app under any name.'

describe('OAuth consent screen destination', () => {
  afterEach(async () => {
    await cleanupContextTestData(sql)
    await cleanupTestOauthClients(sql)
    await sql`DELETE FROM oauth_clients WHERE client_name LIKE ${`${NAME_PREFIX}%`}`
  })

  it('shows the redirect host and a caution for a self-registered client that sends access to a website', async () => {
    const redirectUri = 'https://connector.example.org:8443/oauth/callback?x=1'
    const html = await consentPage(await registerDynamic('<b>Trusted</b> & "Official" Assistant', redirectUri), redirectUri)

    expect(html).toContain('Access will be sent to')
    expect(html).toContain('<span class="destination-host">connector.example.org:8443</span>')
    expect(html).toContain(`${CAUTION} Approve only if you started this yourself and trust <strong>connector.example.org:8443</strong>.`)
    // The name the client chose is shown as text, never as markup.
    expect(html).toContain('&lt;b&gt;Trusted&lt;/b&gt; &amp; &quot;Official&quot; Assistant')
    expect(html).not.toContain('<b>Trusted</b>')
    // Permissions stay ticked until the person unticks them.
    expect(html).toMatch(new RegExp(`<input type="checkbox" name="scope" value="${SCOPE}"[^>]* checked>`))
  })

  it('shows the device address, without the caution, for a self-registered client on loopback', async () => {
    const redirectUri = 'http://127.0.0.1:8976/callback'
    const html = await consentPage(await registerDynamic('local tool', redirectUri), redirectUri)

    expect(html).toContain('<span class="destination-host">127.0.0.1:8976</span>')
    expect(html).toContain('A program on this device.')
    expect(html).not.toContain(CAUTION)
  })

  it('shows an app\'s own scheme, with the caution, for a self-registered native client', async () => {
    const redirectUri = 'cursor://anysphere.cursor-mcp/oauth/callback'
    const html = await consentPage(await registerDynamic('native app', redirectUri), redirectUri)

    expect(html).toContain('<span class="destination-host">cursor://anysphere.cursor-mcp</span>')
    expect(html).toContain('An app on this device.')
    expect(html).toContain(CAUTION)
  })

  it('shows the redirect host without the caution for a client an administrator registered', async () => {
    const redirectUri = 'https://partner.example.net/callback'
    const html = await consentPage(await createTestOauthClient(sql, { scopes: [SCOPE], redirectUri }), redirectUri)

    expect(html).toContain('<span class="destination-host">partner.example.net</span>')
    expect(html).not.toContain(CAUTION)
  })
})
