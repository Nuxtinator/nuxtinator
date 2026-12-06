// PATCH /api/admin/users/:id: a host admin renames a user. The name follows
// the rule registration applies: 2 to 100 characters, no control characters.
import { describe, it, expect, afterEach } from 'vitest'
import { $fetch } from '@nuxt/test-utils/e2e'
import {
  getHostAdminDb,
  cleanupCoreTestData,
  createOperatorAdmin,
  createTestUser,
  getAuthHeaders
} from '../helpers'

describe('PATCH /api/admin/users/:id', () => {
  const sql = getHostAdminDb()

  afterEach(async () => {
    await cleanupCoreTestData(sql)
  })

  async function nameOf(userId: string) {
    const rows = await sql<{ display_name: string }[]>`SELECT display_name FROM users WHERE id = ${userId}`
    return rows[0]!.display_name
  }

  it('renames the user', async () => {
    const { auth } = await createOperatorAdmin(sql)
    const user = await createTestUser(sql, { display_name: 'Before' })

    const res = await $fetch<{ user: { display_name: string } }>(`/api/admin/users/${user.id}`, { method: 'PATCH', body: { display_name: '  After  ' }, ...auth })
    expect(res.user.display_name).toBe('After')
    expect(await nameOf(user.id)).toBe('After')
  })

  it.each([
    ['one character', 'x'],
    ['over 100 characters', 'x'.repeat(101)],
    ['a line break', 'Eve\r\nBcc: someone@example.com'],
    ['a control character', 'Eve\u0000Null']
  ])('returns 400 for a name with %s and keeps the old one', async (_label, display_name) => {
    const { auth } = await createOperatorAdmin(sql)
    const user = await createTestUser(sql, { display_name: 'Before' })

    const err = await $fetch(`/api/admin/users/${user.id}`, { method: 'PATCH', body: { display_name }, ...auth }).catch(e => e)
    expect(err.statusCode).toBe(400)
    expect(await nameOf(user.id)).toBe('Before')
  })

  it('returns 403 for a user who is not a host admin', async () => {
    const caller = await createTestUser(sql)
    const user = await createTestUser(sql, { display_name: 'Before' })

    const err = await $fetch(`/api/admin/users/${user.id}`, { method: 'PATCH', body: { display_name: 'After' }, ...getAuthHeaders(caller) }).catch(e => e)
    expect(err.statusCode).toBe(403)
    expect(await nameOf(user.id)).toBe('Before')
  })
})
