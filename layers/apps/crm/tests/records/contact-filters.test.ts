// Saved contact filters: the per-org user setting `crm:contact_filters`, a
// list of { id, name, where } that parse cleans up and caps.
import { describe, it, expect, afterEach } from 'vitest'
import { $fetch } from '@nuxt/test-utils/e2e'
import {
  getHostAdminDb,
  cleanupCrmTestData,
  createCrmOrgWith,
  createCrmOrg,
  addTestMembership,
  withOrgHeader
} from '../helpers'

const URL = '/api/me/settings/crm/contact_filters'
const WHERE = { match: 'all', rules: [{ field: 'tags', op: 'any_of', value: ['newsletter'] }] }

const sql = getHostAdminDb()
afterEach(async () => { await cleanupCrmTestData(sql) })

describe('saved contact filters', () => {
  it('starts empty, keeps well-formed entries and caps names and count', async () => {
    const { org, auth } = await createCrmOrgWith(sql)
    const opts = withOrgHeader(auth, org.slug)
    expect(await $fetch(URL, opts)).toEqual({ value: [] })

    const many = Array.from({ length: 55 }, (_, i) => ({ id: `f${i}`, name: `Filter ${i}`, where: WHERE }))
    const { value } = await $fetch<{ value: Array<{ id: string, name: string }> }>(URL, {
      method: 'PUT',
      body: {
        value: [
          { id: 'long', name: `  ${'x'.repeat(100)}  `, where: WHERE },
          { id: 'long', name: 'Duplicate id', where: WHERE },
          { id: 'bad id!', name: 'Bad id', where: WHERE },
          { id: 'noname', name: ' ', where: WHERE },
          { id: 'nowhere', name: 'No tree', where: { match: 'all', rules: [] } },
          { id: 'badmatch', name: 'Bad match', where: { match: 'some', rules: WHERE.rules } },
          'junk',
          ...many
        ]
      },
      ...opts
    })
    expect(value.length).toBe(50)
    expect(value[0]).toEqual({ id: 'long', name: 'x'.repeat(80), where: WHERE })
    expect(value.map(v => v.id)).not.toContain('nowhere')
    expect(value[49]!.id).toBe('f48')

    const err = await $fetch(URL, { method: 'PUT', body: { value: { id: 'a' } }, ...opts }).catch(e => e)
    expect(err.statusCode).toBe(400)
  })

  it('keeps each org its own list', async () => {
    const { org, user, auth } = await createCrmOrgWith(sql)
    const other = await createCrmOrg(sql)
    await addTestMembership(sql, { user_id: user.id, org_id: other.id, roles: ['admin'] })

    await $fetch(URL, { method: 'PUT', body: { value: [{ id: 'a1', name: 'News', where: WHERE }] }, ...withOrgHeader(auth, org.slug) })
    expect(await $fetch(URL, withOrgHeader(auth, other.slug))).toEqual({ value: [] })
    expect((await $fetch<{ value: unknown[] }>(URL, withOrgHeader(auth, org.slug))).value.length).toBe(1)
  })
})
