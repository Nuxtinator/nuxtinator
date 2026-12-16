// Contacts in people fields: a task's assignees can name contacts as
// `record:<id>` beside team members. A contact is listed only: no sharing,
// no confirmation, no notice. Fields take contacts only when they allow it,
// filters match them, the directory names them for whoever sees a record
// naming them, and a contact's page lists the work naming them.
import { describe, it, expect, afterEach } from 'vitest'
import { $fetch } from '@nuxt/test-utils/e2e'
import {
  getHostAdminDb,
  cleanupCrmTestData,
  createCrmOrgWith,
  addCrmMember,
  createCrmUser,
  withOrgHeader
} from '../helpers'

const sql = getHostAdminDb()
afterEach(async () => { await cleanupCrmTestData(sql) })

type Opts = ReturnType<typeof withOrgHeader>

interface RecordDetail {
  id: string
  fields: Record<string, unknown>
}

interface Person {
  id: string
  name: string
  kind: 'user' | 'record'
  canOpen: boolean
}

async function create(opts: Opts, type: string, fields: Record<string, unknown>, confirmShare = false): Promise<RecordDetail> {
  return await $fetch<RecordDetail>(`/api/records/entries/${type}`, { method: 'POST', body: confirmShare ? { fields, confirmShare } : { fields }, ...opts })
}

async function patch(opts: Opts, type: string, id: string, fields: Record<string, unknown>): Promise<RecordDetail> {
  return await $fetch<RecordDetail>(`/api/records/entries/${type}/${id}`, { method: 'PATCH', body: { fields }, ...opts })
}

async function status(p: Promise<unknown>): Promise<number> {
  try {
    await p
    return 200
  } catch (err) {
    return (err as { statusCode?: number, response?: { status?: number } }).statusCode ?? (err as { response?: { status?: number } }).response?.status ?? 0
  }
}

describe('contacts in people fields', () => {
  it('a task is assigned to a team member and a contact, without asking to share', async () => {
    const { org, auth, user } = await createCrmOrgWith(sql, ['admin'])
    const opts = withOrgHeader(auth, org.slug)
    const contact = await create(opts, 'contacts', { name: 'test-crm Pat Partner' })

    const task = await create(opts, 'task', { name: 'test-crm Draft report', assignee: [user.id, `record:${contact.id}`] })
    expect(task.fields.assignee).toEqual([user.id, `record:${contact.id}`])

    const reread = await $fetch<RecordDetail>(`/api/records/entries/task/${task.id}`, opts)
    expect(reread.fields.assignee).toEqual([user.id, `record:${contact.id}`])

    const removed = await patch(opts, 'task', task.id, { assignee: [user.id] })
    expect(removed.fields.assignee).toEqual([user.id])
  })

  it('refuses contacts in a field that does not allow them, and unknown contacts', async () => {
    const { org, auth } = await createCrmOrgWith(sql, ['admin'])
    const opts = withOrgHeader(auth, org.slug)
    const other = await create(opts, 'contacts', { name: 'test-crm Other' })

    expect(await status(create(opts, 'contacts', { name: 'test-crm Nested', assigned_to: [`record:${other.id}`] }))).toBe(400)
    expect(await status(create(opts, 'task', { name: 'test-crm Ghost', assignee: ['record:00000000-0000-4000-8000-000000000000'] }))).toBe(400)
  })

  it('a field turned on in the schema takes contacts, and turned off takes no new ones', async () => {
    const { org, auth } = await createCrmOrgWith(sql, ['admin'])
    const opts = withOrgHeader(auth, org.slug)
    const contact = await create(opts, 'contacts', { name: 'test-crm Field Contact' })
    await $fetch('/api/records/schema/types/item/fields', {
      method: 'POST',
      body: { fieldKey: 'owners', kind: 'user_select', label: 'Owners', peopleRecords: true },
      ...opts
    })
    const fields = await $fetch<{ peopleType: string | null, fields: Array<{ key: string, peopleRecords: boolean, peopleType: string | null }> }>('/api/records/schema/types/item/fields', opts)
    expect(fields.peopleType).toBe('contacts')
    expect(fields.fields.find(f => f.key === 'owners')).toMatchObject({ peopleRecords: true, peopleType: 'contacts' })

    const item = await create(opts, 'item', { name: 'test-crm Item', owners: [`record:${contact.id}`] })
    expect(item.fields.owners).toEqual([`record:${contact.id}`])

    await $fetch('/api/records/schema/types/item/fields/owners', { method: 'PATCH', body: { peopleRecords: false }, ...opts })
    const second = await create(opts, 'contacts', { name: 'test-crm Second' })
    expect(await status(patch(opts, 'item', item.id, { owners: [`record:${contact.id}`, `record:${second.id}`] }))).toBe(400)
    // Ones it already names stay writable.
    expect((await patch(opts, 'item', item.id, { owners: [`record:${contact.id}`] })).fields.owners).toEqual([`record:${contact.id}`])
  })

  it('refuses the setting on the contacts type\'s own fields and on fields that rule it out', async () => {
    const { org, auth } = await createCrmOrgWith(sql, ['admin'])
    const opts = withOrgHeader(auth, org.slug)
    const turnOn = (type: string, key: string) =>
      $fetch(`/api/records/schema/types/${type}/fields/${key}`, { method: 'PATCH', body: { peopleRecords: true }, ...opts })

    expect(await status(turnOn('contacts', 'assigned_to'))).toBe(400)
    expect(await status(turnOn('feedback', 'assignee'))).toBe(400)
    const contactsFields = await $fetch<{ peopleType: string | null, fields: Array<{ key: string, peopleRecordsLocked: boolean }> }>('/api/records/schema/types/contacts/fields', opts)
    expect(contactsFields.peopleType).toBeNull()
    expect(contactsFields.fields.find(f => f.key === 'assigned_to')!.peopleRecordsLocked).toBe(true)
  })

  it('with the CRM off, filters match only team members, as the list shows', async () => {
    const { org, auth } = await createCrmOrgWith(sql, ['admin'])
    const opts = withOrgHeader(auth, org.slug)
    const contact = await create(opts, 'contacts', { name: 'test-crm Hidden Contact' })
    const task = await create(opts, 'task', { name: 'test-crm Contact Only', assignee: [`record:${contact.id}`] })
    await sql`UPDATE org_apps SET enabled = false WHERE org_id = ${org.id} AND app_id = 'crm'`

    const list = (filters: Record<string, unknown>) => $fetch<{ items: Array<{ id: string, assignedTo: string[] }> }>('/api/records/entries/task', {
      query: { filters: JSON.stringify(filters) },
      ...opts
    })
    const empty = await list({ assignee: null })
    expect(empty.items.map(i => i.id)).toEqual([task.id])
    expect(empty.items[0]!.assignedTo).toEqual([])
    expect((await list({ assignee: { in: [`record:${contact.id}`] } })).items).toEqual([])
  })

  it('filters by a contact and lists them in the row summary', async () => {
    const { org, auth, user } = await createCrmOrgWith(sql, ['admin'])
    const opts = withOrgHeader(auth, org.slug)
    const contact = await create(opts, 'contacts', { name: 'test-crm Filter Contact' })
    const theirs = await create(opts, 'task', { name: 'test-crm Theirs', assignee: [`record:${contact.id}`] })
    await create(opts, 'task', { name: 'test-crm Mine', assignee: [user.id] })

    const res = await $fetch<{ items: Array<{ id: string, assignedTo: string[] }> }>('/api/records/entries/task', {
      query: { filters: JSON.stringify({ assignee: { in: [`record:${contact.id}`] } }) },
      ...opts
    })
    expect(res.items.map(i => i.id)).toEqual([theirs.id])
    expect(res.items[0]!.assignedTo).toEqual([`record:${contact.id}`])
  })

  it('names a contact for whoever sees a record naming them, and searches contacts', async () => {
    const { org, auth } = await createCrmOrgWith(sql, ['admin'])
    const opts = withOrgHeader(auth, org.slug)
    const contact = await create(opts, 'contacts', { name: 'test-crm Searchable Sam' })
    const linked = await create(opts, 'contacts', { name: 'test-crm Searchable Linked' })
    const account = await createCrmUser(sql)
    await sql`UPDATE records_entries SET user_id = ${account.id} WHERE id = ${linked.id}`

    const search = await $fetch<{ items: Person[] }>('/api/records/users', { query: { q: 'searchable', people: '1' }, ...opts })
    const found = search.items.filter(p => p.kind === 'record')
    expect(found.map(p => p.id)).toEqual([`record:${contact.id}`])
    expect(found[0]!.canOpen).toBe(true)

    const member = await addCrmMember(sql, org.id, ['member'])
    const memberOpts = withOrgHeader(member.auth, org.slug)
    const unnamed = await $fetch<{ items: Person[] }>('/api/records/users', { query: { ids: `record:${contact.id}` }, ...memberOpts })
    expect(unnamed.items).toEqual([])

    await create(opts, 'task', { name: 'test-crm Shared', assignee: [member.user.id, `record:${contact.id}`] }, true)
    const named = await $fetch<{ items: Person[] }>('/api/records/users', { query: { ids: `record:${contact.id}` }, ...memberOpts })
    expect(named.items).toEqual([expect.objectContaining({ id: `record:${contact.id}`, name: 'test-crm Searchable Sam', kind: 'record' })])
  })

  it('lists a contact\'s assigned work, and deleting the contact clears them from it', async () => {
    const { org, auth, user } = await createCrmOrgWith(sql, ['admin'])
    const opts = withOrgHeader(auth, org.slug)
    const contact = await create(opts, 'contacts', { name: 'test-crm Worker' })
    const open = await create(opts, 'task', { name: 'test-crm Open', assignee: [`record:${contact.id}`] })
    const done = await create(opts, 'task', { name: 'test-crm Done', status: 'done', assignee: [user.id, `record:${contact.id}`] })

    const res = await $fetch<{ items: Array<{ id: string, typeKey: string, closed: boolean, status: { label: string } | null }> }>(`/api/records/people/${contact.id}/assigned`, opts)
    expect(res.items.map(i => [i.id, i.closed])).toEqual([[open.id, false], [done.id, true]])
    expect(res.items[0]).toMatchObject({ typeKey: 'task', status: { label: 'To do' } })

    await $fetch(`/api/records/entries/contacts/${contact.id}`, { method: 'DELETE', ...opts })
    const after = await $fetch<RecordDetail>(`/api/records/entries/task/${done.id}`, opts)
    expect(after.fields.assignee).toEqual([user.id])
  })
})
