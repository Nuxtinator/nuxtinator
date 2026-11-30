// records_begin_image_upload / records_complete_image_upload and the comment
// edit/delete tools over the real /mcp transport. Tests that PUT real objects
// skip when no S3 bucket is configured.
import { randomBytes } from 'node:crypto'
import { describe, it, expect, afterEach } from 'vitest'
import { S3Client } from '@bradenmacdonald/s3-lite-client'
import {
  getHostAdminDb,
  cleanupRecordsTestData,
  createRecordsOrgWith,
  addRecordsMember,
  issueMcpBearer,
  callMcpTool,
  type McpToolResult
} from '../helpers'

const sql = getHostAdminDb()
const SKIP_S3 = !process.env.S3_BUCKET_NAME || !process.env.S3_ENDPOINT

const storedKeys: string[] = []

function s3(): S3Client {
  return new S3Client({
    endPoint: process.env.S3_ENDPOINT!,
    region: process.env.S3_REGION || 'us-west-004',
    bucket: process.env.S3_BUCKET_NAME!,
    accessKey: process.env.S3_ACCESS_KEY_ID!,
    secretKey: process.env.S3_SECRET_ACCESS_KEY!,
    pathStyle: true
  })
}

afterEach(async () => {
  await cleanupRecordsTestData(sql)
  while (storedKeys.length) {
    const key = storedKeys.pop()!
    await s3().deleteObject(key)
    await sql`DELETE FROM records_attachment_trash WHERE storage_key = ${key}`
  }
})

function ok(res: McpToolResult): Record<string, unknown> {
  expect(res.isError, res.content.map(c => c.text).join('\n')).toBeFalsy()
  return res.structuredContent!
}

function errorText(res: McpToolResult): string {
  expect(res.isError).toBe(true)
  return res.content.map(c => c.text).join('\n')
}

async function setup() {
  const { org, user } = await createRecordsOrgWith(sql, ['admin'])
  const { token } = await issueMcpBearer(sql, user.id, ['records.read', 'records.write'])
  const created = ok(await callMcpTool(token, 'records_create', { org: org.slug, type: 'task', fields: { name: 'test-records Screenshots' } }))
  const id = (created.record as { id: string }).id
  return { org, user, token, id }
}

// Uploads `name` through the two tools and returns the markdown that shows it.
async function uploadImage(token: string, org: string, id: string, name: string): Promise<{ fileId: string, markdown: string }> {
  const bytes = randomBytes(64)
  const begun = ok(await callMcpTool(token, 'records_begin_image_upload', {
    org, type: 'task', id, filename: name, mime: 'image/png', size: bytes.byteLength
  }))
  storedKeys.push(begun.key as string)
  const put = await fetch(begun.uploadUrl as string, { method: 'PUT', headers: { 'Content-Type': 'image/png' }, body: bytes })
  expect(put.ok).toBe(true)
  const done = ok(await callMcpTool(token, 'records_complete_image_upload', {
    org, type: 'task', id, key: begun.key, filename: name
  }))
  const fileId = (done.file as { id: string }).id
  expect(done.markdown).toBe(`![${name}](attachment:${fileId})`)
  return { fileId, markdown: done.markdown as string }
}

const fieldKeyOf = async (fileId: string) =>
  (await sql<Array<{ field_key: string }>>`SELECT field_key FROM records_attachments WHERE id = ${fileId}`)[0]?.field_key ?? null

describe('records image upload tools', () => {
  it('refuses a file that isn\'t an image and a caller who can\'t see the record', async () => {
    const { org, token, id } = await setup()

    expect(errorText(await callMcpTool(token, 'records_begin_image_upload', {
      org: org.slug, type: 'task', id, filename: 'page.html', mime: 'text/html', size: 10
    }))).toContain('images only')

    const member = await addRecordsMember(sql, org.id, ['member'])
    const { token: memberToken } = await issueMcpBearer(sql, member.user.id, ['records.read', 'records.write'])
    expect((await callMcpTool(memberToken, 'records_begin_image_upload', {
      org: org.slug, type: 'task', id, filename: 'a.png', mime: 'image/png', size: 10
    })).isError).toBe(true)
  })

  it.skipIf(SKIP_S3)('uploads an image that a comment then shows', async () => {
    const { org, token, id } = await setup()
    const { fileId, markdown } = await uploadImage(token, org.slug, id, 'shot.png')

    const added = ok(await callMcpTool(token, 'records_add_comment', {
      org: org.slug, type: 'task', id, body: `Here it is:\n\n${markdown}`
    }))
    const comment = added.comment as { id: string, body: string }
    expect(comment.body).toContain(`attachment:${fileId}`)
    expect(await fieldKeyOf(fileId)).toBe(`comment:${comment.id}`)
  })

  it.skipIf(SKIP_S3)('uploads an image that a description then shows, kept out of the attachments', async () => {
    const { org, token, id } = await setup()
    const { fileId, markdown } = await uploadImage(token, org.slug, id, 'shot.png')

    const updated = ok(await callMcpTool(token, 'records_update', {
      org: org.slug, type: 'task', id, fields: { description: `Steps:\n\n${markdown}` }
    }))
    const fields = (updated.record as { fields: Record<string, unknown> }).fields
    expect(fields.description).toContain(`attachment:${fileId}`)
    expect(fields.attachments ?? []).toEqual([])
    expect(await fieldKeyOf(fileId)).toBe('text:description')
  })

  it.skipIf(SKIP_S3)('edits a comment to swap a linked image for an uploaded one, then deletes it', async () => {
    const { org, token, id } = await setup()
    const added = ok(await callMcpTool(token, 'records_add_comment', {
      org: org.slug, type: 'task', id, body: 'Before:\n\n![old](https://example.com/files/raw/abc)'
    }))
    const commentId = (added.comment as { id: string }).id

    const { fileId, markdown } = await uploadImage(token, org.slug, id, 'shot.png')
    const edited = ok(await callMcpTool(token, 'records_update_comment', {
      org: org.slug, commentId, body: `Before:\n\n${markdown}`
    }))
    const comment = edited.comment as { body: string, editedAt: string | null, images: Array<{ id: string }> }
    expect(comment.body).toBe(`Before:\n\n${markdown}`)
    expect(comment.editedAt).not.toBeNull()
    expect(comment.images.map(i => i.id)).toEqual([fileId])
    expect(await fieldKeyOf(fileId)).toBe(`comment:${commentId}`)

    ok(await callMcpTool(token, 'records_delete_comment', { org: org.slug, commentId }))
    expect(await fieldKeyOf(fileId)).toBeNull()
    expect(await sql`SELECT 1 FROM records_comments WHERE id = ${commentId}`).toHaveLength(0)
  })
})

describe('records comment edit and delete tools', () => {
  it('lets only the author or a moderator change a comment', async () => {
    const { org, token, id } = await setup()
    const added = ok(await callMcpTool(token, 'records_add_comment', { org: org.slug, type: 'task', id, body: 'Mine' }))
    const commentId = (added.comment as { id: string }).id

    const member = await addRecordsMember(sql, org.id, ['member'])
    const { token: memberToken } = await issueMcpBearer(sql, member.user.id, ['records.read', 'records.write'])
    expect((await callMcpTool(memberToken, 'records_update_comment', { org: org.slug, commentId, body: 'Theirs' })).isError).toBe(true)
    expect((await callMcpTool(memberToken, 'records_delete_comment', { org: org.slug, commentId })).isError).toBe(true)

    const edited = ok(await callMcpTool(token, 'records_update_comment', { org: org.slug, commentId, body: 'Still mine' }))
    expect((edited.comment as { body: string }).body).toBe('Still mine')
    expect(errorText(await callMcpTool(token, 'records_update_comment', {
      org: org.slug, commentId: '00000000-0000-4000-8000-000000000000', body: 'x'
    }))).toContain('Comment not found')
  })
})
