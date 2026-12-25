// POST /api/o/[orgSlug]/invite — per-org invite. Requires org.members.invite.
// Subset-delegation: cannot grant a permission you don't hold yourself.
import { describe, it, expect, afterEach, afterAll, beforeEach } from 'vitest'
import { $fetch } from '@nuxt/test-utils/e2e'
import { randomUUID } from 'node:crypto'
import {
  getHostAdminDb,
  cleanupTenancyTestData,
  createOrgWithAdmin,
  createTenancyUser,
  addTestMembership,
  withOrgHeader,
  getAuthHeaders,
  waitForMailTo,
  extractTokenFromBody,
  clearMailhog
} from '../helpers'

interface SentInvite { id: string, kind: string, url: string }

describe('POST /api/o/[orgSlug]/invite', () => {
  const sql = getHostAdminDb()

  beforeEach(async () => {
    await clearMailhog()
  })

  afterEach(async () => {
    await cleanupTenancyTestData(sql)
  })
  it('returns 403 when caller lacks org.members.invite (member role)', async () => {
    const { org } = await createOrgWithAdmin(sql)
    const member = await createTenancyUser(sql)
    await addTestMembership(sql, { user_id: member.id, org_id: org.id, roles: ['member'] })

    const err = await $fetch(`/api/o/${org.slug}/invite`, {
      method: 'POST',
      body: { email: 'someone@example.com', display_name: 'X', roles: ['member'] },
      ...withOrgHeader(getAuthHeaders(member), org.slug)
    }).catch(e => e)
    expect(err.statusCode).toBe(403)
  })

  it('returns 400 for invalid email', async () => {
    const { org, auth } = await createOrgWithAdmin(sql)
    const err = await $fetch(`/api/o/${org.slug}/invite`, {
      method: 'POST',
      body: { email: 'not-an-email', display_name: 'X', roles: ['member'] },
      ...withOrgHeader(auth, org.slug)
    }).catch(e => e)
    expect(err.statusCode).toBe(400)
  })

  it('returns 400 for an address mail can\'t be sent to, and invites nobody', async () => {
    const { org, auth } = await createOrgWithAdmin(sql)
    for (const email of ['test-tenancy-odd@example.com,evil.example', '<test-tenancy-odd@example.com>', 'test-tenancy-odd(x)@example.com']) {
      const err = await $fetch(`/api/o/${org.slug}/invite`, {
        method: 'POST',
        body: { email, display_name: 'X', roles: ['member'] },
        ...withOrgHeader(auth, org.slug)
      }).catch(e => e)
      expect(err.statusCode, email).toBe(400)
    }
    expect(await sql`SELECT 1 FROM invites WHERE email LIKE '%test-tenancy-odd%'`).toHaveLength(0)
  })

  it('admin invites a new email → an invite for this org + email sent; no user row', async () => {
    const { org, auth } = await createOrgWithAdmin(sql)
    const email = `test-tenancy-orginvite-${randomUUID().slice(0, 8)}@example.com`

    const res = await $fetch<{ invite: SentInvite, status: string }>(`/api/o/${org.slug}/invite`, {
      method: 'POST',
      body: { email, display_name: 'New Person', roles: ['member'] },
      ...withOrgHeader(auth, org.slug)
    })
    expect(res.status).toBe('pending')

    const users = await sql`SELECT 1 FROM users WHERE email = ${email}`
    expect(users.length).toBe(0)

    const orgs = await sql<{ roles: string[] }[]>`SELECT roles FROM invite_orgs WHERE invite_id = ${res.invite.id} AND org_id = ${org.id}`
    expect(orgs[0]!.roles).toEqual(['member'])

    const msg = await waitForMailTo(email)
    const token = extractTokenFromBody(msg.body, 'token')
    const info = await $fetch(`/api/auth/invite-info?token=${token}`)
    expect(info.orgs[0]!.slug).toBe(org.slug)
  })

  it('returns 409 when an invite is already pending for that email in this org', async () => {
    const { org, auth } = await createOrgWithAdmin(sql)
    const email = `test-tenancy-orginvite-${randomUUID().slice(0, 8)}@example.com`
    await $fetch(`/api/o/${org.slug}/invite`, { method: 'POST', body: { email, roles: ['member'] }, ...withOrgHeader(auth, org.slug) })
    const err = await $fetch(`/api/o/${org.slug}/invite`, { method: 'POST', body: { email, roles: ['member'] }, ...withOrgHeader(auth, org.slug) }).catch(e => e)
    expect(err.statusCode).toBe(409)
  })

  it('creates a link invite, lists it, and revokes it', async () => {
    const { org, auth } = await createOrgWithAdmin(sql)
    const res = await $fetch<{ invite: SentInvite, status: string }>(`/api/o/${org.slug}/invite`, {
      method: 'POST',
      body: { link: true, display_name: 'test-tenancy-link', roles: ['member'] },
      ...withOrgHeader(auth, org.slug)
    })
    expect(res.invite.kind).toBe('link')
    expect(res.invite.url).toMatch(/\/accept-invite\?token=/)

    const list = await $fetch<{ invites: Array<{ id: string, kind: string }> }>(`/api/o/${org.slug}/invites`, withOrgHeader(auth, org.slug))
    expect(list.invites.map(i => i.id)).toContain(res.invite.id)

    await $fetch(`/api/o/${org.slug}/invites/${res.invite.id}`, { method: 'DELETE', ...withOrgHeader(auth, org.slug) })
    const after = await sql`SELECT 1 FROM invites WHERE id = ${res.invite.id}`
    expect(after.length).toBe(0)
  })

  it('admin attaches an existing user → no email sent, membership created', async () => {
    const { org, auth } = await createOrgWithAdmin(sql)
    const existing = await createTenancyUser(sql)

    const res = await $fetch<{ invite: SentInvite, status: string }>(`/api/o/${org.slug}/invite`, {
      method: 'POST',
      body: { email: existing.email, roles: ['member'] },
      ...withOrgHeader(auth, org.slug)
    })
    expect(res.status).toBe('attached')

    const memberships = await sql<{ c: number }[]>`
      SELECT count(*)::int as c FROM memberships WHERE user_id = ${existing.id} AND org_id = ${org.id}
    `
    expect(memberships[0]!.c).toBe(1)

    let mailErr: unknown = null
    try { await waitForMailTo(existing.email, 800) } catch (e) { mailErr = e }
    expect(mailErr).not.toBeNull()
  })

  it('returns 409 when target is already a member', async () => {
    const { org, auth } = await createOrgWithAdmin(sql)
    const existing = await createTenancyUser(sql)
    await addTestMembership(sql, { user_id: existing.id, org_id: org.id, roles: ['member'] })

    const err = await $fetch(`/api/o/${org.slug}/invite`, {
      method: 'POST',
      body: { email: existing.email, roles: ['member'] },
      ...withOrgHeader(auth, org.slug)
    }).catch(e => e)
    expect(err.statusCode).toBe(409)
  })

  it('returns 400 for an unknown role name', async () => {
    const { org, auth } = await createOrgWithAdmin(sql)
    const err = await $fetch(`/api/o/${org.slug}/invite`, {
      method: 'POST',
      body: { email: `test-tenancy-${randomUUID().slice(0, 8)}@example.com`, display_name: 'X', roles: ['fake_role'] },
      ...withOrgHeader(auth, org.slug)
    }).catch(e => e)
    expect(err.statusCode).toBe(400)
  })

  it('admin can invite at the admin role (admin holds every permission)', async () => {
    const { org, auth } = await createOrgWithAdmin(sql)
    const email = `test-tenancy-${randomUUID().slice(0, 8)}@example.com`

    const res = await $fetch<{ invite: SentInvite, status: string }>(`/api/o/${org.slug}/invite`, {
      method: 'POST',
      body: { email, display_name: 'New Admin', roles: ['admin'] },
      ...withOrgHeader(auth, org.slug)
    })
    expect(res.status).toBe('pending')
    const orgs = await sql<{ roles: string[] }[]>`SELECT roles FROM invite_orgs WHERE invite_id = ${res.invite.id}`
    expect(orgs[0]!.roles).toEqual(['admin'])
  })
})

describe('resend / revoke of an org invite', () => {
  const sql = getHostAdminDb()

  afterEach(async () => {
    await sql`DELETE FROM activity_logs WHERE event_type = 'ORG_INVITE_RESEND'`
    await cleanupTenancyTestData(sql)
  })

  async function inviterIn(org: { slug: string, id: string }, auth: Parameters<typeof withOrgHeader>[0]) {
    const role = await $fetch(`/api/o/${org.slug}/roles`, {
      method: 'POST',
      body: { name: 'InviteOnly', permissions: ['org.members.invite', 'org.members.read'] },
      ...withOrgHeader(auth, org.slug)
    })
    const user = await createTenancyUser(sql)
    await addTestMembership(sql, { user_id: user.id, org_id: org.id, roles: [role.name] })
    return { user, role: role.name as string }
  }

  async function linkInvite(org: { slug: string }, auth: Parameters<typeof withOrgHeader>[0], roles: string[]) {
    const res = await $fetch<{ invite: SentInvite, status: string }>(`/api/o/${org.slug}/invite`, {
      method: 'POST',
      body: { link: true, display_name: 'test-tenancy-link', roles },
      ...withOrgHeader(auth, org.slug)
    })
    return res.invite.id as string
  }

  it('an inviter cannot resend or revoke an invite granting more than they hold', async () => {
    const { org, auth } = await createOrgWithAdmin(sql)
    const { user } = await inviterIn(org, auth)
    const inviteId = await linkInvite(org, auth, ['admin'])

    const resend = await $fetch(`/api/o/${org.slug}/invites/${inviteId}/resend`, {
      method: 'POST',
      ...withOrgHeader(getAuthHeaders(user), org.slug)
    }).catch(e => e)
    expect(resend.statusCode).toBe(403)

    const revoke = await $fetch(`/api/o/${org.slug}/invites/${inviteId}`, {
      method: 'DELETE',
      ...withOrgHeader(getAuthHeaders(user), org.slug)
    }).catch(e => e)
    expect(revoke.statusCode).toBe(403)
  })

  it('an inviter can resend an invite within their own permissions', async () => {
    const { org, auth } = await createOrgWithAdmin(sql)
    const { user, role } = await inviterIn(org, auth)
    const inviteId = await linkInvite(org, auth, [role])

    const res = await $fetch(`/api/o/${org.slug}/invites/${inviteId}/resend`, {
      method: 'POST',
      ...withOrgHeader(getAuthHeaders(user), org.slug)
    })
    expect(res.url).toMatch(/\/accept-invite\?token=/)
  })

  it('an org admin cannot resend an invite that also grants another org', async () => {
    const { org, auth } = await createOrgWithAdmin(sql)
    const { org: other } = await createOrgWithAdmin(sql)
    const inviteId = await linkInvite(org, auth, ['member'])
    await sql`INSERT INTO invite_orgs (invite_id, org_id, roles) VALUES (${inviteId}, ${other.id}, ${['admin']})`

    const err = await $fetch(`/api/o/${org.slug}/invites/${inviteId}/resend`, {
      method: 'POST',
      ...withOrgHeader(auth, org.slug)
    }).catch(e => e)
    expect(err.statusCode).toBe(403)
  })

  const resend = (org: { slug: string }, auth: Parameters<typeof withOrgHeader>[0], inviteId: string) =>
    $fetch(`/api/o/${org.slug}/invites/${inviteId}/resend`, { method: 'POST', ...withOrgHeader(auth, org.slug) })

  it('one invite is resent at most 3 times a day; the refused resend leaves its link alone', async () => {
    const { org, auth } = await createOrgWithAdmin(sql)
    const inviteId = await linkInvite(org, auth, ['member'])

    for (let i = 0; i < 3; i++) await resend(org, auth, inviteId)
    const [before] = await sql<{ token_hash: string }[]>`SELECT token_hash FROM invites WHERE id = ${inviteId}`

    const err = await resend(org, auth, inviteId).catch(e => e)
    expect(err.statusCode).toBe(429)
    const [after] = await sql<{ token_hash: string }[]>`SELECT token_hash FROM invites WHERE id = ${inviteId}`
    expect(after!.token_hash).toBe(before!.token_hash)

    const other = await linkInvite(org, auth, ['member'])
    expect((await resend(org, auth, other)).url).toMatch(/\/accept-invite\?token=/)
  })

  it('one person resends at most 20 invites an hour; other members are not held back', async () => {
    const { org, auth } = await createOrgWithAdmin(sql)
    const invites: string[] = []
    for (let i = 0; i < 7; i++) invites.push(await linkInvite(org, auth, ['member']))

    // 3 resends each for the first six invites, then 2 for the seventh: 20.
    for (let i = 0; i < 20; i++) await resend(org, auth, invites[Math.floor(i / 3)]!)

    const err = await resend(org, auth, invites[6]!).catch(e => e)
    expect(err.statusCode).toBe(429)

    const colleague = await createTenancyUser(sql)
    await addTestMembership(sql, { user_id: colleague.id, org_id: org.id, roles: ['admin'] })
    expect((await resend(org, getAuthHeaders(colleague), invites[6]!)).url).toMatch(/\/accept-invite\?token=/)
  })
})
