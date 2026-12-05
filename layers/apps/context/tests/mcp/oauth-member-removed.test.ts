// Removing a person from an org revokes their consents there and the tokens
// of the apps they approved there. Apps they approved in another of their
// orgs, and other members' connections, keep working.
import { describe, it, expect, afterEach } from 'vitest'
import { $fetch, fetch } from '@nuxt/test-utils/e2e'
import {
  getHostAdminDb,
  cleanupContextTestData,
  cleanupTestOauthClients,
  createContextUser,
  createContextOrg,
  addTestMembership,
  createTestOauthClient,
  createTestOauthToken,
  getOauthResource,
  getAuthHeaders,
  withOrgHeader,
  bearer,
  type TestUser
} from '../helpers'

const sql = getHostAdminDb()
const SCOPE = 'context.read'

type Org = Awaited<ReturnType<typeof createContextOrg>>

// An app the user approved in `org`: its consent there, and a live token family.
async function connect(user: TestUser, org: Org) {
  const clientId = await createTestOauthClient(sql, { scopes: [SCOPE] })
  await sql`
    INSERT INTO oauth_consents (client_id, user_id, resource, scope, org_id)
    VALUES (${clientId}, ${user.id}, ${await getOauthResource()}, ${SCOPE}, ${org.id})
  `
  return await createTestOauthToken(sql, user, [SCOPE], { clientId })
}

async function consentRevoked(user: TestUser, clientId: string): Promise<boolean> {
  const rows = await sql<{ revoked: boolean }[]>`SELECT revoked FROM oauth_consents WHERE user_id = ${user.id} AND client_id = ${clientId}`
  return rows[0]!.revoked
}

async function family(familyId: string) {
  const rows = await sql<{ revoked: boolean, revoked_reason: string | null }[]>`
    SELECT revoked, revoked_reason FROM oauth_token_families WHERE family_id = ${familyId}
  `
  return { ...rows[0]! }
}

async function tokenStatus(token: string, org: Org): Promise<number> {
  return (await fetch('/api/context/templates', bearer(token, { 'x-active-org': org.slug }))).status
}

// A member of two orgs with an app approved in each, and a second member of
// the first org with a connection of their own.
async function scenario() {
  const admin = await createContextUser(sql)
  const member = await createContextUser(sql)
  const bystander = await createContextUser(sql)
  const left = await createContextOrg(sql)
  const kept = await createContextOrg(sql)
  await addTestMembership(sql, { user_id: admin.id, org_id: left.id, roles: ['admin'] })
  for (const org of [left, kept]) await addTestMembership(sql, { user_id: member.id, org_id: org.id, roles: ['admin'] })
  await addTestMembership(sql, { user_id: bystander.id, org_id: left.id, roles: ['admin'] })

  return {
    admin,
    member,
    bystander,
    left,
    kept,
    inLeft: await connect(member, left),
    inKept: await connect(member, kept),
    theirs: await connect(bystander, left)
  }
}

async function expectRemovedFromLeft(s: Awaited<ReturnType<typeof scenario>>) {
  expect(await consentRevoked(s.member, s.inLeft.clientId)).toBe(true)
  expect(await family(s.inLeft.familyId)).toEqual({ revoked: true, revoked_reason: 'membership_removed' })
  expect(await tokenStatus(s.inLeft.token, s.kept)).toBe(401)

  expect(await consentRevoked(s.member, s.inKept.clientId)).toBe(false)
  expect((await family(s.inKept.familyId)).revoked).toBe(false)
  expect(await tokenStatus(s.inKept.token, s.kept)).toBe(200)
  expect(await tokenStatus(s.inKept.token, s.left)).toBe(404)

  expect(await consentRevoked(s.bystander, s.theirs.clientId)).toBe(false)
  expect(await tokenStatus(s.theirs.token, s.left)).toBe(200)
}

describe('OAuth connections of a person removed from an org', () => {
  afterEach(async () => {
    await cleanupTestOauthClients(sql)
    await cleanupContextTestData(sql)
  })

  it('while they are a member, a token works in either org, whichever one its app was approved in', async () => {
    const s = await scenario()
    for (const app of [s.inLeft, s.inKept]) {
      expect(await tokenStatus(app.token, s.left)).toBe(200)
      expect(await tokenStatus(app.token, s.kept)).toBe(200)
    }
  })

  it('an org admin removing them revokes their consents there and those apps\' tokens', async () => {
    const s = await scenario()

    await $fetch(`/api/o/${s.left.slug}/members/${s.member.id}`, { method: 'DELETE', ...withOrgHeader(getAuthHeaders(s.admin), s.left.slug) })

    await expectRemovedFromLeft(s)
    const [logged] = await sql<{ metadata: Record<string, unknown> }[]>`
      SELECT metadata FROM activity_logs WHERE event_type = 'oauth.consent_revoked' AND user_id = ${s.member.id}
    `
    expect(logged!.metadata).toMatchObject({ reason: 'membership_removed', org_id: s.left.id, consents_revoked: 1, families_revoked: 1 })
  })

  it('a host admin removing them does the same', async () => {
    const s = await scenario()
    const host = await createContextUser(sql, { is_admin: true })

    await $fetch(`/api/admin/orgs/${s.left.id}/members/${s.member.id}`, { method: 'DELETE', ...getAuthHeaders(host) })

    await expectRemovedFromLeft(s)
  })

  it('joining the org again does not bring the consent or the token back', async () => {
    const s = await scenario()
    await $fetch(`/api/o/${s.left.slug}/members/${s.member.id}`, { method: 'DELETE', ...withOrgHeader(getAuthHeaders(s.admin), s.left.slug) })

    await addTestMembership(sql, { user_id: s.member.id, org_id: s.left.id, roles: ['admin'] })
    expect(await consentRevoked(s.member, s.inLeft.clientId)).toBe(true)
    expect(await tokenStatus(s.inLeft.token, s.left)).toBe(401)
  })
})
