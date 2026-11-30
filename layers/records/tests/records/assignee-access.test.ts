// Who a people field lets in, and the confirmation before it does. Only
// fields declared as handing a record to someone (task assignee, contacts'
// assigned to) make it visible to the people they name; an item's People
// field only records who's involved. A write that names someone who can't
// otherwise see the record is refused (409) until resent confirmed, over
// HTTP and MCP alike. Plus attachments fields: hydration, removal queueing
// the stored object for deletion, and presence filters.
import { describe, it, expect, afterEach } from 'vitest'
import { $fetch } from '@nuxt/test-utils/e2e'
import { randomUUID } from 'node:crypto'
import {
  getHostAdminDb,
  cleanupRecordsTestData,
  createRecordsOrgWith,
  addRecordsMember,
  withOrgHeader,
  issueMcpBearer,
  callMcpTool
} from '../helpers'

const sql = getHostAdminDb()
afterEach(async () => { await cleanupRecordsTestData(sql) })

type Opts = ReturnType<typeof withOrgHeader>

interface RecordDetail {
  id: string
  fields: Record<string, unknown>
}

async function create(opts: Opts, type: string, fields: Record<string, unknown>, confirmShare = false): Promise<RecordDetail> {
  return await $fetch<RecordDetail>(`/api/records/entries/${type}`, {
    method: 'POST',
    body: confirmShare ? { fields, confirmShare } : { fields },
    ...opts
  })
}

async function patch(opts: Opts, type: string, id: string, fields: Record<string, unknown>, confirmShare = false): Promise<RecordDetail> {
  return await $fetch<RecordDetail>(`/api/records/entries/${type}/${id}`, {
    method: 'PATCH',
    body: confirmShare ? { fields, confirmShare } : { fields },
    ...opts
  })
}

async function canSee(opts: Opts, type: string, id: string): Promise<boolean> {
  try {
    await $fetch(`/api/records/entries/${type}/${id}`, opts)
    return true
  } catch {
    return false
  }
}

describe('people fields and access', () => {
  it('an assignee sees the task; someone in an item\'s People field doesn\'t see the item', async () => {
    const { org, auth } = await createRecordsOrgWith(sql, ['member'])
    const owner = withOrgHeader(auth, org.slug)
    const sam = await addRecordsMember(sql, org.id)
    const samOpts = withOrgHeader(sam.auth, org.slug)

    const item = await create(owner, 'item', { name: 'test-records Pizza night', people: [sam.user.id] })
    expect(item.fields.people).toEqual([sam.user.id])
    expect(await canSee(samOpts, 'item', item.id)).toBe(false)

    const task = await create(owner, 'task', { name: 'test-records Buy flour', assignee: sam.user.id }, true)
    expect(await canSee(samOpts, 'task', task.id)).toBe(true)
  })

  it('a task takes several assignees, who all see it', async () => {
    const { org, auth, user } = await createRecordsOrgWith(sql, ['member'])
    const owner = withOrgHeader(auth, org.slug)
    const sam = await addRecordsMember(sql, org.id)
    const kim = await addRecordsMember(sql, org.id)

    const task = await create(owner, 'task', { name: 'test-records Paint the hall', assignee: [sam.user.id, kim.user.id] }, true)
    expect(task.fields.assignee).toEqual([sam.user.id, kim.user.id])
    expect(await canSee(withOrgHeader(sam.auth, org.slug), 'task', task.id)).toBe(true)
    expect(await canSee(withOrgHeader(kim.auth, org.slug), 'task', task.id)).toBe(true)

    // One bare id stands for a list of one.
    expect((await patch(owner, 'task', task.id, { assignee: user.id })).fields.assignee).toEqual([user.id])
    expect((await patch(owner, 'task', task.id, { assignee: null })).fields.assignee).toEqual([])
  })

  it('asks before assigning someone who can\'t see the record, and not otherwise', async () => {
    const { org, auth, user } = await createRecordsOrgWith(sql, ['member'])
    const owner = withOrgHeader(auth, org.slug)
    const sam = await addRecordsMember(sql, org.id)
    const task = await create(owner, 'task', { name: 'test-records Book the oven' })

    const refused = await patch(owner, 'task', task.id, { assignee: sam.user.id }).catch(e => e)
    expect(refused.statusCode).toBe(409)
    expect(refused.data.data).toMatchObject({ code: 'records.share_confirmation', users: [{ id: sam.user.id }] })
    expect((await $fetch<RecordDetail>(`/api/records/entries/task/${task.id}`, owner)).fields.assignee).toEqual([])

    expect((await patch(owner, 'task', task.id, { assignee: sam.user.id }, true)).fields.assignee).toEqual([sam.user.id])
    // Assigning yourself, or someone the record is already shared with, just saves.
    expect((await patch(owner, 'task', task.id, { assignee: user.id })).fields.assignee).toEqual([user.id])
    const other = await addRecordsMember(sql, org.id)
    await $fetch(`/api/records/entries/task/${task.id}/shares`, { method: 'POST', body: { userId: other.user.id }, ...owner })
    expect((await patch(owner, 'task', task.id, { assignee: other.user.id })).fields.assignee).toEqual([other.user.id])
  })

  it('an MCP write that would share needs share: true', async () => {
    const { org, user } = await createRecordsOrgWith(sql, ['member'])
    const sam = await addRecordsMember(sql, org.id)
    const { token } = await issueMcpBearer(sql, user.id, ['records.read', 'records.write'])

    const refused = await callMcpTool(token, 'records_create', {
      org: org.slug,
      type: 'task',
      fields: { name: 'test-records Agent task', assignee: sam.user.id }
    })
    expect(refused.isError).toBe(true)
    expect(refused.content[0]!.text).toMatch(/can't see this task yet/)

    const created = await callMcpTool(token, 'records_create', {
      org: org.slug,
      type: 'task',
      fields: { name: 'test-records Agent task', assignee: sam.user.id },
      share: true
    })
    expect(created.isError).toBeFalsy()
  })
})

describe('attachments fields', () => {
  async function seedFile(orgId: string, recordId: string, name: string, order: number): Promise<string> {
    const id = randomUUID()
    await sql`
      INSERT INTO records_attachments (id, record_id, field_key, storage_key, filename, mime, size_bytes, sort_order, org_id)
      VALUES (${id}, ${recordId}, 'attachments', ${`records/test-records-${id}.png`}, ${name}, 'image/png', 1234, ${order}, ${orgId})
    `
    return id
  }

  it('keeps the images in a description and the record\'s files in step', async () => {
    const { org, auth } = await createRecordsOrgWith(sql, ['member'])
    const owner = withOrgHeader(auth, org.slug)
    const task = await create(owner, 'task', { name: 'test-records Illustrated' })
    const shot = await seedFile(org.id, task.id, 'shot.png', 0)
    const chart = await seedFile(org.id, task.id, 'chart.png', 1)
    const contract = await seedFile(org.id, task.id, 'contract.png', 2)
    const image = (id: string) => `![x](attachment:${id})`
    const fileIds = (rec: RecordDetail) => (rec.fields.attachments as Array<{ id: string }>).map(f => f.id)

    // A file the text never shows is left alone throughout.
    const both = await patch(owner, 'task', task.id, { description: `Before ${image(shot)} between ${image(chart)} after` })
    expect(fileIds(both)).toEqual([shot, chart, contract])

    // Taking an image out of the text deletes its file.
    const oneLeft = await patch(owner, 'task', task.id, { description: `Before between ${image(chart)} after` })
    expect(fileIds(oneLeft)).toEqual([chart, contract])

    // Removing a file takes its image out of the text.
    const noImages = await patch(owner, 'task', task.id, { attachments: { values: [{ value: chart, delete: true }] } })
    expect(fileIds(noImages)).toEqual([contract])
    expect(noImages.fields.description).toBe('Before between  after')

    // An image whose file doesn't exist is never stored.
    const dangling = await patch(owner, 'task', task.id, { description: `Gone ${image(randomUUID())}` })
    expect(dangling.fields.description).toBe('Gone ')
    expect(fileIds(dangling)).toEqual([contract])
    await sql`DELETE FROM records_attachment_trash WHERE storage_key LIKE 'records/test-records-%'`
  })

  it('keeps a description\'s own images with the field, out of its attachments', async () => {
    const { org, auth, user } = await createRecordsOrgWith(sql, ['member'])
    const owner = withOrgHeader(auth, org.slug)
    const sam = await addRecordsMember(sql, org.id)
    const task = await create(owner, 'task', { name: 'test-records Screenshots' })
    const seedDraft = async (userId: string) => {
      const id = randomUUID()
      await sql`
        INSERT INTO records_attachments (id, record_id, field_key, storage_key, filename, mime, size_bytes, sort_order, org_id)
        VALUES (${id}, ${task.id}, ${`comment-draft:${userId}`}, ${`records/test-records-${id}.png`}, 'shot.png', 'image/png', 1234, 0, ${org.id})
      `
      return id
    }
    const image = (id: string) => `![x](attachment:${id})`
    const fieldKeyOf = async (id: string) =>
      (await sql<Array<{ field_key: string }>>`SELECT field_key FROM records_attachments WHERE id = ${id}`)[0]?.field_key ?? null

    // Saving the text takes the writer's draft; someone else's draft is stripped.
    const mine = await seedDraft(user.id)
    const theirs = await seedDraft(sam.user.id)
    const saved = await patch(owner, 'task', task.id, { description: `A ${image(mine)} B ${image(theirs)}` })
    expect(saved.fields.description).toBe(`A ${image(mine)} B `)
    expect(saved.fields.attachments ?? []).toEqual([])
    expect((saved as RecordDetail & { images: Array<{ id: string }> }).images.map(f => f.id)).toEqual([mine])
    expect(await fieldKeyOf(mine)).toBe('text:description')
    expect(await fieldKeyOf(theirs)).toBe(`comment-draft:${sam.user.id}`)

    // Taking the image out of the text deletes its file.
    const cleared = await patch(owner, 'task', task.id, { description: 'A B' })
    expect((cleared as RecordDetail & { images: unknown[] }).images).toEqual([])
    expect(await fieldKeyOf(mine)).toBeNull()
    await sql`DELETE FROM records_attachment_trash WHERE storage_key LIKE 'records/test-records-%'`
  })

  it('hydrates files in order, removes them through a patch, and filters by presence', async () => {
    const { org, auth } = await createRecordsOrgWith(sql, ['member'])
    const owner = withOrgHeader(auth, org.slug)
    const withFiles = await create(owner, 'item', { name: 'test-records Photos' })
    const without = await create(owner, 'item', { name: 'test-records No photos' })
    const first = await seedFile(org.id, withFiles.id, 'crust.png', 0)
    const second = await seedFile(org.id, withFiles.id, 'oven.png', 1)

    const detail = await $fetch<RecordDetail>(`/api/records/entries/item/${withFiles.id}`, owner)
    const files = detail.fields.attachments as Array<{ id: string, name: string, mime: string, size: number, url: string }>
    expect(files.map(f => f.name)).toEqual(['crust.png', 'oven.png'])
    expect(files[0]).toMatchObject({ id: first, mime: 'image/png', size: 1234 })
    expect(files[0]!.url).toMatch(/^https?:\/\//)

    const none = await $fetch<{ items: Array<{ id: string }> }>('/api/records/entries/item', {
      ...owner,
      query: { filters: JSON.stringify({ attachments: null }) }
    })
    expect(none.items.map(i => i.id)).toEqual([without.id])

    // A file can't be added by id, only by upload.
    await expect(patch(owner, 'item', withFiles.id, { attachments: [first, randomUUID()] })).rejects.toMatchObject({ statusCode: 400 })

    // Only plain images open in the browser; anything else downloads as bytes.
    const page = await seedFile(org.id, withFiles.id, 'page.html', 2)
    await sql`UPDATE records_attachments SET mime = 'text/html' WHERE id = ${page}`
    const served = (await $fetch<RecordDetail>(`/api/records/entries/item/${withFiles.id}`, owner)).fields.attachments as Array<{ id: string, url: string }>
    const html = new URL(served.find(f => f.id === page)!.url)
    expect(html.searchParams.get('response-content-type')).toBe('application/octet-stream')
    expect(html.searchParams.get('response-content-disposition')).toMatch(/^attachment;/)
    expect(new URL(served.find(f => f.id === first)!.url).searchParams.get('response-content-disposition')).toMatch(/^inline;/)
    await sql`DELETE FROM records_attachments WHERE id = ${page}`

    const kept = await patch(owner, 'item', withFiles.id, { attachments: [second] })
    expect((kept.fields.attachments as Array<{ id: string }>).map(f => f.id)).toEqual([second])
    const queued = await sql`SELECT 1 FROM records_attachment_trash WHERE storage_key = ${`records/test-records-${first}.png`}`
    expect(queued).toHaveLength(1)
    await sql`DELETE FROM records_attachment_trash WHERE storage_key LIKE 'records/test-records-%'`
  })
})

describe('required files', () => {
  it('a files field can\'t be made required, since files arrive after the record exists', async () => {
    const { org, auth } = await createRecordsOrgWith(sql, ['admin'])
    const owner = withOrgHeader(auth, org.slug)
    await expect($fetch('/api/records/schema/types/item/fields', {
      method: 'POST',
      body: { fieldKey: 'receipts', kind: 'attachments', label: 'Receipts', required: true },
      ...owner
    })).rejects.toMatchObject({ statusCode: 400 })
    await expect($fetch('/api/records/schema/types/item/fields/attachments', {
      method: 'PATCH',
      body: { required: true },
      ...owner
    })).rejects.toMatchObject({ statusCode: 400 })
  })
})
