// A host app's own rules for org slugs and names, and the `org.updated` hook.
// The host here is tests/fixtures/host-org-rules.ts: it refuses a slug that
// starts with `test-tenancy-blocked` and a name that contains it, and logs
// every `org.updated` payload as a `test_tenancy_org_updated` event.
import { describe, it, expect, afterEach } from 'vitest'
import { randomUUID } from 'node:crypto'
import {
  getHostAdminDb,
  cleanupTenancyTestData,
  createOperatorAdmin,
  createOrgWithAdmin,
  createTestOrg,
  withOrgHeader
} from '../helpers'
import { tenancyApi as $fetch } from '../helpers/server'

const okSlug = () => `test-tenancy-${randomUUID().slice(0, 8)}`
const blockedSlug = () => `test-tenancy-blocked-${randomUUID().slice(0, 8)}`

describe('host rules for org slugs and names', () => {
  const sql = getHostAdminDb()

  afterEach(async () => {
    await sql`DELETE FROM activity_logs WHERE event_type = 'test_tenancy_org_updated'`
    await cleanupTenancyTestData(sql)
  })

  it('POST /api/admin/orgs refuses a slug or name the host rejects, with the host\'s message', async () => {
    const { auth } = await createOperatorAdmin(sql)
    const slug = blockedSlug()

    const badSlug = await $fetch<any>('/api/admin/orgs', { method: 'POST', body: { name: 'Acme', slug }, ...auth }).catch(e => e)
    expect(badSlug.statusCode).toBe(400)
    expect(badSlug.data.statusMessage).toBe('That address is not available.')
    expect(await sql`SELECT 1 FROM orgs WHERE slug = ${slug}`).toHaveLength(0)

    const fine = okSlug()
    const badName = await $fetch<any>('/api/admin/orgs', { method: 'POST', body: { name: 'test-tenancy-blocked Inc', slug: fine }, ...auth }).catch(e => e)
    expect(badName.statusCode).toBe(400)
    expect(badName.data.statusMessage).toBe('That name is not available.')
    expect(await sql`SELECT 1 FROM orgs WHERE slug = ${fine}`).toHaveLength(0)
  })

  it('the built-in slug rule answers before the host\'s', async () => {
    const { auth } = await createOperatorAdmin(sql)
    const err = await $fetch<any>('/api/admin/orgs', { method: 'POST', body: { name: 'Acme', slug: 'test-tenancy-blocked NOPE' }, ...auth }).catch(e => e)
    expect(err.statusCode).toBe(400)
    expect(err.data.statusMessage).toContain('Slug')
  })

  it('PATCH /api/o/[orgSlug] refuses a rejected slug or name and leaves the org as it was', async () => {
    const { org, auth } = await createOrgWithAdmin(sql)
    const headers = withOrgHeader(auth, org.slug)

    const badSlug = await $fetch<any>(`/api/o/${org.slug}/`, { method: 'PATCH', body: { slug: blockedSlug() }, ...headers }).catch(e => e)
    expect(badSlug.statusCode).toBe(400)
    expect(badSlug.data.statusMessage).toBe('That address is not available.')

    const badName = await $fetch<any>(`/api/o/${org.slug}/`, { method: 'PATCH', body: { name: 'A test-tenancy-blocked name' }, ...headers }).catch(e => e)
    expect(badName.statusCode).toBe(400)
    expect(badName.data.statusMessage).toBe('That name is not available.')

    const [row] = await sql<{ slug: string, name: string }[]>`SELECT slug, name FROM orgs WHERE id = ${org.id}`
    expect(row).toEqual({ slug: org.slug, name: org.name })
  })

  it('PATCH /api/admin/orgs/[orgId] refuses a rejected slug or name', async () => {
    const { auth } = await createOperatorAdmin(sql)
    const org = await createTestOrg(sql)

    const badSlug = await $fetch<any>(`/api/admin/orgs/${org.id}`, { method: 'PATCH', body: { slug: blockedSlug() }, ...auth }).catch(e => e)
    expect(badSlug.statusCode).toBe(400)
    expect(badSlug.data.statusMessage).toBe('That address is not available.')

    const badName = await $fetch<any>(`/api/admin/orgs/${org.id}`, { method: 'PATCH', body: { name: 'test-tenancy-blocked' }, ...auth }).catch(e => e)
    expect(badName.statusCode).toBe(400)

    const [row] = await sql<{ slug: string, name: string }[]>`SELECT slug, name FROM orgs WHERE id = ${org.id}`
    expect(row).toEqual({ slug: org.slug, name: org.name })
  })

  it('an org whose slug the host now rejects can still be renamed while the slug stays', async () => {
    const { org, auth } = await createOrgWithAdmin(sql, { slug: blockedSlug() })

    const res = await $fetch<{ name: string, slug: string }>(`/api/o/${org.slug}/`, {
      method: 'PATCH',
      body: { name: 'Renamed', slug: org.slug },
      ...withOrgHeader(auth, org.slug)
    })
    expect(res).toMatchObject({ name: 'Renamed', slug: org.slug })
  })
})

describe('org.updated hook', () => {
  const sql = getHostAdminDb()

  afterEach(async () => {
    await sql`DELETE FROM activity_logs WHERE event_type = 'test_tenancy_org_updated'`
    await cleanupTenancyTestData(sql)
  })

  const payloads = async (orgId: string) =>
    (await sql<{ metadata: Record<string, string> }[]>`
      SELECT metadata FROM activity_logs
      WHERE event_type = 'test_tenancy_org_updated' AND metadata->>'orgId' = ${orgId}
      ORDER BY timestamp
    `).map(r => r.metadata)

  it('fires with the new and previous values when an org admin changes the name or slug', async () => {
    const { org, auth } = await createOrgWithAdmin(sql)
    const slug = okSlug()

    await $fetch(`/api/o/${org.slug}/`, { method: 'PATCH', body: { name: 'Renamed', slug }, ...withOrgHeader(auth, org.slug) })

    expect(await payloads(org.id)).toEqual([
      { orgId: org.id, name: 'Renamed', slug, previousName: org.name, previousSlug: org.slug }
    ])
  })

  it('fires when a host admin changes the slug', async () => {
    const { auth } = await createOperatorAdmin(sql)
    const org = await createTestOrg(sql)
    const slug = okSlug()

    await $fetch(`/api/admin/orgs/${org.id}`, { method: 'PATCH', body: { slug }, ...auth })

    expect(await payloads(org.id)).toEqual([
      { orgId: org.id, name: org.name, slug, previousName: org.name, previousSlug: org.slug }
    ])
  })

  it('stays quiet when a save changes neither', async () => {
    const { org, auth } = await createOrgWithAdmin(sql)
    const { auth: hostAuth } = await createOperatorAdmin(sql)

    await $fetch(`/api/o/${org.slug}/`, { method: 'PATCH', body: { name: org.name, slug: org.slug }, ...withOrgHeader(auth, org.slug) })
    await $fetch(`/api/admin/orgs/${org.id}`, { method: 'PATCH', body: { suspended: true }, ...hostAuth })

    expect(await payloads(org.id)).toEqual([])
  })
})
