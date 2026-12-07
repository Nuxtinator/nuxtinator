// A saved reply to the person who sent a feedback item, for someone on the
// team to review and send: one per item, shared by the team. It is written in
// the item's Reply tab or by an AI app through MCP; an AI app replaces its own
// draft but never a teammate's. Its pictures move from the writer's uploads to
// the record's files under DRAFT_FILES_KEY, so they last until it is sent or
// discarded. Sending it (feedback-messages.ts) takes the pictures and removes
// the draft.

import type { Transaction } from 'kysely'
import type { Database } from '#core/server/database/schema'
import type { TenantContext } from '#tenant/server'
import { listRecordAttachments, recordsImageDraftKey } from '#records/server'
import type { RecordsAttachmentValue } from '#records'
import { DRAFT_FILES_KEY } from './feedback-items'
import { itemForMail } from './feedback-messages'
import { noteImageFileIds } from './feedback-note'

type Tx = Transaction<Database>

export interface FeedbackDraftView {
  markdown: string
  then: 'pending' | 'done' | null
  authorName: string
  /** The AI app that wrote it; null when a person saved it. */
  clientName: string | null
  updatedAt: string
  images: RecordsAttachmentValue[]
}

export async function getFeedbackDraft(tx: Tx, recordId: string): Promise<FeedbackDraftView | null> {
  const row = await tx
    .selectFrom('feedback_drafts as d')
    .leftJoin('users as u', 'u.id', 'd.author_user_id')
    .select(['d.markdown', 'd.then_status', 'd.client_name', 'd.updated_at', 'u.display_name', 'u.email'])
    .where('d.record_id', '=', recordId)
    .executeTakeFirst()
  if (!row) return null
  const images = (await listRecordAttachments(tx, [recordId], [DRAFT_FILES_KEY])).get(recordId)?.get(DRAFT_FILES_KEY) ?? []
  return {
    markdown: row.markdown,
    then: row.then_status,
    authorName: row.display_name || row.email || 'Someone',
    clientName: row.client_name,
    updatedAt: row.updated_at.toISOString(),
    images
  }
}

export interface SaveFeedbackDraftInput {
  recordId: string
  /** The reply as Markdown (the records rich text editor's), pictures included. */
  body: string
  then: 'pending' | 'done' | null
  /** The AI app saving it through MCP; omit when a person saves it. */
  clientName?: string
}

export async function saveFeedbackDraft(tx: Tx, ctx: TenantContext, input: SaveFeedbackDraftInput): Promise<void> {
  const item = await itemForMail(tx, input.recordId)
  if (!item.email || !item.submitterId) {
    throw createError({ statusCode: 400, statusMessage: 'This person left no email address, so there\'s no reply to draft.' })
  }
  if (input.clientName) {
    const existing = await tx.selectFrom('feedback_drafts').select('client_name').where('record_id', '=', input.recordId).executeTakeFirst()
    if (existing && existing.client_name === null) {
      throw createError({ statusCode: 409, statusMessage: 'A teammate\'s draft is waiting on this item, and it isn\'t replaced.' })
    }
  }

  const shown = noteImageFileIds(input.body)
  if (shown.length > 0) {
    await tx
      .updateTable('records_attachments')
      .set({ field_key: DRAFT_FILES_KEY })
      .where('record_id', '=', input.recordId)
      .where('field_key', '=', recordsImageDraftKey(ctx.userId))
      .where('id', 'in', shown)
      .execute()
  }
  let dropped = tx
    .deleteFrom('records_attachments')
    .where('record_id', '=', input.recordId)
    .where('field_key', '=', DRAFT_FILES_KEY)
  if (shown.length > 0) dropped = dropped.where('id', 'not in', shown)
  await dropped.execute()

  const values = {
    markdown: input.body,
    then_status: input.then,
    author_user_id: ctx.userId,
    client_name: input.clientName ?? null,
    updated_at: new Date()
  }
  await tx
    .insertInto('feedback_drafts')
    .values({ record_id: input.recordId, ...values })
    .onConflict(oc => oc.column('record_id').doUpdateSet(values))
    .execute()
}

/** Removes the item's draft and its pictures. */
export async function discardFeedbackDraft(tx: Tx, recordId: string): Promise<void> {
  await tx.deleteFrom('feedback_drafts').where('record_id', '=', recordId).execute()
  await tx
    .deleteFrom('records_attachments')
    .where('record_id', '=', recordId)
    .where('field_key', '=', DRAFT_FILES_KEY)
    .execute()
}
