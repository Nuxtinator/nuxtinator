// Images shown in a record's rich text: comments and rich text fields. Each is
// a file on the record in records_attachments, written in the text as
// `![name](attachment:<file id>)`. An image uploaded before its text is saved
// waits under the uploader's draft key; the save that shows it moves it to the
// text's own key (`comment:<id>` for a comment, `text:<field key>` for a
// field), so it never appears among the record's attachments fields.
// `sweepImageDrafts` deletes drafts no save took within a day.

import { sql } from 'kysely'
import type { Transaction } from 'kysely'
import type { Database } from '#core/server/database/schema'
import { listOrgScopes, withOrgScope } from '#tenant/server'
import type { TenantContext } from '#tenant/server'
import type { RecordsAttachmentValue } from '#records'
import {
  addRecordAttachment,
  beginRecordAttachmentUpload,
  completeRecordAttachmentUpload,
  listRecordAttachments,
  type RecordsAttachmentFile,
  type RecordsAttachmentUpload
} from './attachments'

type Tx = Transaction<Database>

// Only these show as images in the browser (see attachments.ts).
export const RECORDS_IMAGE_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/avif'])

const DRAFT_PREFIX = 'comment-draft:'
const DRAFT_LIFETIME = sql`interval '1 day'`
const TEXT_PREFIX = 'text:'

/** The field key of the images a user uploaded and hasn't saved in any text yet. */
export const recordsImageDraftKey = (userId: string) => `${DRAFT_PREFIX}${userId}`

/** The field key of the images a rich text field shows. */
export const recordsTextImageKey = (fieldKey: string) => `${TEXT_PREFIX}${fieldKey}`

function requireImage(mime: string): void {
  if (!RECORDS_IMAGE_TYPES.has(mime)) {
    throw createError({ statusCode: 400, statusMessage: 'Text can show PNG, JPEG, GIF, WebP or AVIF images only.' })
  }
}

/**
 * Uploads an image for text the caller is writing on the record. It waits as
 * the caller's draft until a save shows it. The caller has already checked
 * that the caller may comment on the record.
 */
export async function addDraftImage(
  tx: Tx,
  ctx: TenantContext,
  recordId: string,
  file: RecordsAttachmentFile
): Promise<RecordsAttachmentValue> {
  requireImage(file.mime)
  return await addRecordAttachment(tx, ctx, recordId, recordsImageDraftKey(ctx.userId), file)
}

/**
 * Starts a draft image upload the client sends straight to storage (see
 * `beginRecordAttachmentUpload`). The caller has already checked that the
 * caller may comment on the record.
 */
export async function beginDraftImageUpload(
  tx: Tx,
  ctx: TenantContext,
  recordId: string,
  file: { filename: string, mime: string, size: number }
): Promise<RecordsAttachmentUpload> {
  requireImage(file.mime)
  return await beginRecordAttachmentUpload(tx, recordId, recordsImageDraftKey(ctx.userId), file)
}

/** Takes an image sent to a `beginDraftImageUpload` URL as the caller's draft. */
export async function completeDraftImageUpload(
  tx: Tx,
  ctx: TenantContext,
  recordId: string,
  upload: { key: string, filename: string }
): Promise<RecordsAttachmentValue> {
  const file = await completeRecordAttachmentUpload(tx, ctx, recordId, recordsImageDraftKey(ctx.userId), upload)
  requireImage(file.mime)
  return file
}

/** The images the record's rich text fields show, with their current links. */
export async function listRecordTextImages(tx: Tx, recordId: string): Promise<RecordsAttachmentValue[]> {
  const keys = await tx
    .selectFrom('records_attachments')
    .select('field_key')
    .distinct()
    .where('record_id', '=', recordId)
    .where('field_key', 'like', `${TEXT_PREFIX}%`)
    .execute()
  const byField = (await listRecordAttachments(tx, [recordId], keys.map(k => k.field_key))).get(recordId)
  return [...byField?.values() ?? []].flat()
}

/** Deletes draft images no save took within a day of upload, one org at a time. */
export async function sweepImageDrafts(): Promise<void> {
  for (const orgId of await listOrgScopes()) {
    await withOrgScope(orgId, tx => tx
      .deleteFrom('records_attachments')
      .where('field_key', 'like', `${DRAFT_PREFIX}%`)
      .where('created_at', '<', sql<Date>`now() - ${DRAFT_LIFETIME}`)
      .execute())
  }
}
