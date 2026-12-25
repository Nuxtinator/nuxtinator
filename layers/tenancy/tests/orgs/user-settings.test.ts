// Per-user settings (`registerUserSetting`, /api/me/settings): defaults stay in
// code, a row holds only what the user chose, a per-org setting has one value
// per org, and RLS keeps every row to its own user.
import { describe, it, expect, afterEach } from 'vitest'
import { $fetch } from '@nuxt/test-utils/e2e'
import {
  getHostAdminDb,
  getAppUserDb,
  cleanupTenancyTestData,
  createOrgWithAdmin,
  createTenancyUser,
  addTestMembership,
  withOrgHeader,
  createTestOauthToken,
  cleanupTestOauthClients
} from '../helpers'

const THEME = '/api/me/settings/test-tenancy/theme'
const PINS = '/api/me/settings/test-tenancy/pins'

describe('Per-user settings', () => {
  const sql = getHostAdminDb()
  const app = getAppUserDb()

  afterEach(async () => {
    await cleanupTestOauthClients(sql)
    await cleanupTenancyTestData(sql)
  })

  async function rows(userId: string) {
    return await sql<{ key: string, value: unknown, org_id: string | null }[]>`
      select key, value, org_id from core_user_settings where user_id = ${userId} order by key, org_id nulls first
    `
  }

  it('reads the default with no row, the override once set, and the default again after a reset', async () => {
    const { org, auth, user } = await createOrgWithAdmin(sql)
    const headers = withOrgHeader(auth, org.slug)

    expect(await $fetch(THEME, headers)).toEqual({ value: 'light' })
    expect(await rows(user.id)).toEqual([])

    expect(await $fetch(THEME, { method: 'PUT', body: { value: 'dark' }, ...headers })).toEqual({ value: 'dark' })
    expect(await $fetch(THEME, headers)).toEqual({ value: 'dark' })
    expect(await rows(user.id)).toEqual([{ key: 'theme', value: 'dark', org_id: null }])

    expect(await $fetch(THEME, { method: 'DELETE', ...headers })).toEqual({ value: 'light' })
    expect(await rows(user.id)).toEqual([])
  })

  it('runs values through parse on write and refuses what parse rejects', async () => {
    const { org, auth, user } = await createOrgWithAdmin(sql)
    const headers = withOrgHeader(auth, org.slug)

    expect(await $fetch(THEME, { method: 'PUT', body: { value: '  DARK ' }, ...headers })).toEqual({ value: 'dark' })
    expect(await $fetch(PINS, { method: 'PUT', body: { value: ['a', 1, 'b', 'c', 'd'] }, ...headers })).toEqual({ value: ['a', 'b', 'c'] })

    const err = await $fetch(PINS, { method: 'PUT', body: { value: 'a' }, ...headers }).catch(e => e)
    expect(err.statusCode).toBe(400)
    const missing = await $fetch(PINS, { method: 'PUT', body: { other: 1 }, ...headers }).catch(e => e)
    expect(missing.statusCode).toBe(400)

    expect((await rows(user.id)).map(r => r.value)).toEqual([['a', 'b', 'c'], 'dark'])
  })

  it('refuses keys that are not registered user settings', async () => {
    const { org, auth } = await createOrgWithAdmin(sql)
    const headers = withOrgHeader(auth, org.slug)

    for (const path of ['/api/me/settings/test-tenancy/nope', '/api/me/settings/core/app_layout']) {
      expect((await $fetch<any>(path, headers).catch(e => e)).statusCode).toBe(404)
      expect((await $fetch<any>(path, { method: 'PUT', body: { value: 1 }, ...headers }).catch(e => e)).statusCode).toBe(404)
    }
  })

  it('keeps a per-org setting apart in each org and shares a user-wide one', async () => {
    const a = await createOrgWithAdmin(sql)
    const b = await createOrgWithAdmin(sql)
    await addTestMembership(sql, { user_id: a.user.id, org_id: b.org.id })
    const inA = withOrgHeader(a.auth, a.org.slug)
    const inB = withOrgHeader(a.auth, b.org.slug)

    await $fetch(PINS, { method: 'PUT', body: { value: ['only-a'] }, ...inA })
    expect(await $fetch(PINS, inA)).toEqual({ value: ['only-a'] })
    expect(await $fetch(PINS, inB)).toEqual({ value: [] })
    await $fetch(PINS, { method: 'PUT', body: { value: ['only-b'] }, ...inB })
    expect(await $fetch(PINS, inA)).toEqual({ value: ['only-a'] })
    await $fetch(PINS, { method: 'DELETE', ...inB })
    expect(await $fetch(PINS, inA)).toEqual({ value: ['only-a'] })

    const noOrg = await $fetch(PINS, a.auth).catch(e => e)
    expect(noOrg.statusCode).toBe(400)

    await $fetch(THEME, { method: 'PUT', body: { value: 'dark' }, ...inA })
    expect(await $fetch(THEME, inB)).toEqual({ value: 'dark' })
    expect(await $fetch(THEME, a.auth)).toEqual({ value: 'dark' })

    expect(await rows(a.user.id)).toEqual([
      { key: 'pins', value: ['only-a'], org_id: a.org.id },
      { key: 'theme', value: 'dark', org_id: null }
    ])
  })

  it('shows a user only their own rows under RLS', async () => {
    const { org, user: owner } = await createOrgWithAdmin(sql)
    const other = await createTenancyUser(sql)
    await addTestMembership(sql, { user_id: other.id, org_id: org.id })
    await sql`
      insert into core_user_settings (user_id, org_id, namespace, key, value) values
        (${owner.id}, null, 'test-tenancy', 'theme', '"dark"'::jsonb),
        (${owner.id}, ${org.id}, 'test-tenancy', 'pins', '["x"]'::jsonb)
    `

    const visibleTo = async (userId: string) => await app.begin(async (tx) => {
      await tx`select set_config('app.current_org', ${org.id}, true)`
      await tx`select set_config('app.current_user', ${userId}, true)`
      return (await tx<{ key: string }[]>`select key from core_user_settings where user_id = ${owner.id} order by key`).map(r => r.key)
    })
    expect(await visibleTo(owner.id)).toEqual(['pins', 'theme'])
    expect(await visibleTo(other.id)).toEqual([])

    const forged = await app.begin(async (tx) => {
      await tx`select set_config('app.current_org', ${org.id}, true)`
      await tx`select set_config('app.current_user', ${other.id}, true)`
      await tx`insert into core_user_settings (user_id, org_id, namespace, key, value) values (${owner.id}, ${org.id}, 'test-tenancy', 'other', '1'::jsonb)`
    }).catch(e => e)
    expect(forged).toBeInstanceOf(Error)

    const noUser = await app.begin(async (tx) => {
      await tx`select set_config('app.current_org', ${org.id}, true)`
      return await tx`select 1 from core_user_settings where user_id = ${owner.id}`
    })
    expect(noUser.length).toBe(0)
  })

  it('refuses OAuth tokens', async () => {
    const { org, user } = await createOrgWithAdmin(sql)
    const { token } = await createTestOauthToken(sql, user, ['org.members.read'])
    const headers = { headers: { 'authorization': `Bearer ${token}`, 'x-active-org': org.slug } }

    expect((await $fetch(THEME, headers).catch(e => e)).statusCode).toBe(403)
    expect((await $fetch(THEME, { method: 'PUT', body: { value: 'dark' }, ...headers }).catch(e => e)).statusCode).toBe(403)
    expect((await $fetch(THEME, { method: 'DELETE', ...headers }).catch(e => e)).statusCode).toBe(403)
    expect(await rows(user.id)).toEqual([])
  })
})
