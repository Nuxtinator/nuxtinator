// The conversation with the person who sent a feedback item.
//
// A team message is saved on the item and emailed to the person, with their
// page's link. It is written as rich text: its Markdown is kept beside a plain
// text `body`, and the pictures in it move from the writer's drafts to the
// message's own files, which the email shows through the person's link. A
// message can put the item in Pending (waiting on their answer) or mark it
// done; the one that marks it done is of kind `resolution`, and keeps the
// finished item on the person's page for a while (feedback-public.ts). Sent
// from the item's saved draft (feedback-drafts.ts), it takes the draft's
// pictures and removes the draft. When the `feedback` mail stream has a domain that receives mail,
// it goes out from there with `feedback+<reply token>@<domain>` as Reply-To, so
// answering the email lands on the item; otherwise it goes out on core's
// system stream and the person answers on their page. Their answer, from
// either, brings a Pending item back to New and marks it unread for the team.

import { randomUUID } from 'node:crypto'
import { sql, type Transaction } from 'kysely'
import type { Database } from '#core/server/database/schema'
import type { TenantContext } from '#tenant/server'
import { enqueueMail, resolveMailSender } from '#core/server/utils/mail'
import { createNotification } from '#core/server/utils/notifications'
import { filterRecipients } from '#core/server/utils/team-access'
import { getSetting } from '#core/server/utils/settings-store'
import { applyFieldPatch, getRecord, listRecordAttachments, recordsImageDraftKey } from '#records/server'
import type { RecordsAttachmentValue } from '#records'
import { FEEDBACK_RECORD_TYPE } from '../../app/utils/manifests/feedback'
import type { FeedbackMessageKind, FeedbackMessageVia, FeedbackSubmission } from '../database/schema'
import { feedbackSystemContext } from './feedback-access'
import { DRAFT_FILES_KEY, feedbackHeadline, itemReplyToken, messageFilesKey, submitterFileUrl, submitterLinkUrl, submitterToken, touchFeedbackItem } from './feedback-items'
import { noteImageFileIds, notePlainText, renderFeedbackNote } from './feedback-note'
import { buildFeedbackReplyEmail } from './reply-email'
import { DEFAULT_NOTIFY_SETTING_KEY, FEEDBACK_SETTINGS_NAMESPACE, feedbackItemLink, resolveFeedbackNotifyRecipientIds } from './notify-recipients'

type Tx = Transaction<Database>

export const FEEDBACK_MAIL_STREAM = 'feedback'
export const FEEDBACK_REPLY_LOCAL = 'feedback'
export const MESSAGE_CAP = 10_000

export interface FeedbackMessageView {
  id: string
  direction: 'in' | 'out'
  authorUserId: string | null
  authorName: string
  body: string
  /** The message as written, when it is rich text. */
  markdown: string | null
  via: FeedbackMessageVia
  sentTo: string | null
  kind: FeedbackMessageKind
  /** The images a rich text message shows. */
  images: RecordsAttachmentValue[]
  createdAt: string
}

export async function listFeedbackMessages(tx: Tx, recordId: string): Promise<FeedbackMessageView[]> {
  const rows = await tx
    .selectFrom('feedback_messages as m')
    .leftJoin('users as u', 'u.id', 'm.author_user_id')
    .select(['m.id', 'm.direction', 'm.author_user_id', 'm.author_label', 'm.body', 'm.markdown', 'm.via', 'm.sent_to', 'm.kind', 'm.created_at', 'u.display_name', 'u.email'])
    .where('m.record_id', '=', recordId)
    .orderBy('m.created_at', 'desc')
    .limit(500)
    .execute()
  const rich = rows.filter(r => r.markdown !== null).map(r => messageFilesKey(r.id))
  const files = (await listRecordAttachments(tx, [recordId], rich)).get(recordId)
  return rows.map(r => ({
    id: r.id,
    direction: r.direction,
    authorUserId: r.author_user_id,
    authorName: r.author_label || r.display_name || r.email || (r.direction === 'in' ? 'Them' : 'The team'),
    body: r.body,
    markdown: r.markdown,
    via: r.via,
    sentTo: r.sent_to,
    kind: r.kind,
    images: files?.get(messageFilesKey(r.id)) ?? [],
    createdAt: r.created_at.toISOString()
  }))
}

export interface ItemForMail {
  recordId: string
  name: string
  type: string
  submission: FeedbackSubmission
  createdAt: Date
  submitterId: string | null
  email: string | null
  submitterName: string
}

export async function itemForMail(tx: Tx, recordId: string): Promise<ItemForMail> {
  const row = await tx
    .selectFrom('feedback_items as fi')
    .innerJoin('records_entries as re', 're.id', 'fi.record_id')
    .leftJoin('feedback_submitters as s', 's.id', 'fi.submitter_id')
    .select(['fi.record_id', 're.name', 're.data', 'fi.submission', 're.created_at', 'fi.submitter_id', 's.email', 's.name as s_name', 'fi.submitter_name'])
    .where('fi.record_id', '=', recordId)
    .executeTakeFirst()
  if (!row) throw createError({ statusCode: 404, statusMessage: 'Feedback not found' })
  return {
    recordId: row.record_id,
    name: row.name,
    type: String((row.data as Record<string, unknown>).type ?? 'bug'),
    submission: row.submission ?? {},
    createdAt: row.created_at,
    submitterId: row.submitter_id,
    email: row.email,
    submitterName: row.s_name || row.submitter_name
  }
}

// Their own words, never the team's title for the item.
export function feedbackReplySubject(item: ItemForMail): string {
  return `Re: ${item.submission?.problem_description || item.submission?.suggested_fix ? feedbackHeadline(item.type, item.submission) : 'your feedback'}`
}

// Where an emailed answer should go, when the feedback stream can receive.
export async function replyAddress(tx: Tx, orgId: string | null, recordId: string): Promise<string | null> {
  const sender = await resolveMailSender(FEEDBACK_MAIL_STREAM, orgId, { tx }).catch(() => null)
  if (!sender) return null
  return `${FEEDBACK_REPLY_LOCAL}+${await itemReplyToken(tx, recordId)}@${sender.domain}`
}

export interface SendFeedbackMessageInput {
  recordId: string
  /** The message as Markdown (the records rich text editor's), pictures included. */
  body: string
  /** Put the item in Pending, waiting on the person's answer, or mark it done. */
  status?: 'pending' | 'done' | null
  /** The message is the item's saved draft, as reviewed: sending it removes the draft. */
  fromDraft?: boolean
}

const CLOSED = new Set(['done', 'archive'])

// Saves a team member's message to the person who sent the item and queues
// the email (sent once the transaction commits).
export async function sendFeedbackMessage(tx: Tx, ctx: TenantContext, input: SendFeedbackMessageInput): Promise<FeedbackMessageView> {
  const item = await itemForMail(tx, input.recordId)
  if (!item.email || !item.submitterId) {
    throw createError({ statusCode: 400, statusMessage: 'This person left no email address, so they can\'t be written to.' })
  }
  const token = await submitterToken(tx, item.submitterId)
  if (!token) throw createError({ statusCode: 400, statusMessage: 'This person has no feedback page.' })

  // The pictures the writer uploaded for this message, and those of the draft
  // it was sent from, become its own files.
  const messageId = randomUUID()
  const imageIds = noteImageFileIds(input.body)
  const sources = [recordsImageDraftKey(ctx.userId), ...(input.fromDraft ? [DRAFT_FILES_KEY] : [])]
  const moved = imageIds.length > 0
    ? await tx
      .updateTable('records_attachments')
      .set({ field_key: messageFilesKey(messageId) })
      .where('record_id', '=', input.recordId)
      .where('field_key', 'in', sources)
      .where('id', 'in', imageIds)
      .returning('id')
      .execute()
    : []
  const shown = new Set(moved.map(f => f.id.toLowerCase()))
  const note = renderFeedbackNote(input.body, id => shown.has(id) ? submitterFileUrl(token, id) : null)
  const plain = notePlainText(input.body)

  const sender = await tx.selectFrom('users').select(['display_name', 'email']).where('id', '=', ctx.userId).executeTakeFirst()
  const senderName = sender?.display_name || sender?.email || 'The team'
  const replyTo = await replyAddress(tx, ctx.orgId, input.recordId)
  const appName = String(useRuntimeConfig().appName || '')
  const { html, text } = buildFeedbackReplyEmail({
    message: note.text,
    messageHtml: note.html,
    senderName,
    appName,
    type: item.type,
    submission: item.submission,
    submittedAt: item.createdAt,
    linkUrl: submitterLinkUrl(token),
    replyByEmail: !!replyTo
  })

  const kind = input.status === 'done' ? 'resolution' : 'message'
  const row = await tx
    .insertInto('feedback_messages')
    .values({
      id: messageId,
      record_id: input.recordId,
      direction: 'out',
      author_user_id: ctx.userId,
      author_label: '',
      body: plain,
      markdown: input.body,
      via: 'team',
      sent_to: item.email,
      kind
    })
    .returning(['id', 'created_at'])
    .executeTakeFirstOrThrow()

  await enqueueMail(tx, {
    stream: replyTo ? FEEDBACK_MAIL_STREAM : 'system',
    orgId: ctx.orgId,
    fromName: appName ? `${senderName} (${appName})` : senderName,
    to: item.email,
    ...(replyTo ? { replyTo } : {}),
    subject: feedbackReplySubject(item),
    html,
    text,
    ref: input.recordId
  })

  if (input.fromDraft) {
    await tx.deleteFrom('feedback_drafts').where('record_id', '=', input.recordId).execute()
    await tx.deleteFrom('records_attachments').where('record_id', '=', input.recordId).where('field_key', '=', DRAFT_FILES_KEY).execute()
  }

  await touchFeedbackItem(tx, input.recordId)
  if (input.status === 'pending') {
    await applyFieldPatch(tx, ctx, FEEDBACK_RECORD_TYPE, input.recordId, { status: 'pending' }, { sharing: 'ask' })
  } else if (input.status === 'done') {
    const record = await getRecord(tx, ctx, FEEDBACK_RECORD_TYPE, input.recordId)
    if (!CLOSED.has(record.status ?? '')) {
      await applyFieldPatch(tx, ctx, FEEDBACK_RECORD_TYPE, input.recordId, { status: 'done' }, { sharing: 'ask' })
    }
  }

  return {
    id: row.id,
    direction: 'out',
    authorUserId: ctx.userId,
    authorName: senderName,
    body: plain,
    markdown: input.body,
    via: 'team',
    sentTo: item.email,
    kind,
    images: [],
    createdAt: row.created_at.toISOString()
  }
}

export interface ReceiveFeedbackMessageInput {
  recordId: string
  body: string
  via: Exclude<FeedbackMessageVia, 'team'>
  /** Who wrote it, when not the item's submitter (someone the email was forwarded to). */
  authorLabel?: string
}

// Saves the person's answer, brings a Pending or closed item back to New (an
// emailed reply can answer an item the team already closed), and tells the
// team. Runs as the system: the person has no account here.
export async function receiveFeedbackMessage(tx: Tx, orgId: string | null, input: ReceiveFeedbackMessageInput): Promise<void> {
  const item = await itemForMail(tx, input.recordId)
  const authorName = input.authorLabel || item.submitterName || item.email || 'They'
  await tx
    .insertInto('feedback_messages')
    .values({
      record_id: input.recordId,
      direction: 'in',
      author_user_id: null,
      author_label: authorName,
      body: input.body,
      via: input.via
    })
    .execute()
  await touchFeedbackItem(tx, input.recordId, { inbound: true })

  const ctx = feedbackSystemContext(orgId)
  const record = await getRecord(tx, ctx, FEEDBACK_RECORD_TYPE, input.recordId)
  if (record.status === 'pending' || record.status === 'done' || record.status === 'archive') {
    await applyFieldPatch(tx, ctx, FEEDBACK_RECORD_TYPE, input.recordId, { status: 'new' }, { system: { actorLabel: `${authorName}'s reply` } })
  }

  await notifyTeamOfReply(tx, orgId, {
    recordId: input.recordId,
    title: record.name,
    authorName,
    body: input.body,
    projectId: (record.fields.project as { id?: string } | null)?.id ?? null,
    assigneeIds: Array.isArray(record.fields.assignee) ? (record.fields.assignee as Array<{ id?: string } | string>).map(a => typeof a === 'string' ? a : a.id ?? '').filter(Boolean) : []
  })
}

// The item's assignees, else the project's notify list (else the org default),
// plus the team members who wrote to the person, limited to people who can see
// the project.
async function notifyTeamOfReply(tx: Tx, orgId: string | null, n: { recordId: string, title: string, authorName: string, body: string, projectId: string | null, assigneeIds: string[] }): Promise<void> {
  let recipients = n.assigneeIds
  if (recipients.length === 0 && n.projectId) {
    const project = await tx.selectFrom('projects').select('post_meta').where('id', '=', n.projectId).executeTakeFirst()
    recipients = resolveFeedbackNotifyRecipientIds(project?.post_meta)
    if (recipients.length === 0) recipients = await getSetting<string[]>(tx, FEEDBACK_SETTINGS_NAMESPACE, DEFAULT_NOTIFY_SETTING_KEY)
  }
  const writers = await teamWritersOf(tx, orgId, n.recordId)
  recipients = [...new Set([...recipients, ...writers])]
  if (n.projectId) recipients = await filterRecipients(tx, 'projects', n.projectId, recipients)
  if (recipients.length === 0) return
  const known = await tx.selectFrom('users').select('id').where('id', 'in', recipients).execute()
  if (known.length === 0) return
  await createNotification(tx, known.map(u => ({
    userId: u.id,
    appId: 'feedback',
    title: `${n.authorName} replied: ${n.title}`,
    body: n.body.slice(0, 200),
    link: feedbackItemLink(n.recordId),
    email: 'immediate' as const
  })))
}

// Team members who have written to the item's person and still belong to the org.
async function teamWritersOf(tx: Tx, orgId: string | null, recordId: string): Promise<string[]> {
  let q = tx
    .selectFrom('feedback_messages as m')
    .select('m.author_user_id')
    .distinct()
    .where('m.record_id', '=', recordId)
    .where('m.direction', '=', 'out')
    .where('m.author_user_id', 'is not', null)
  if (orgId) {
    // Raw SQL because memberships is typed only when the tenancy layer is loaded.
    q = q.where(sql<boolean>`exists (
      select 1 from memberships ms where ms.user_id = m.author_user_id and ms.org_id = ${orgId}
    )`)
  }
  return (await q.execute()).map(r => r.author_user_id!).filter(Boolean)
}

// Unread for a user: the person wrote since that user last opened the item.
export async function markFeedbackItemRead(tx: Tx, recordId: string, userId: string): Promise<void> {
  await tx
    .insertInto('feedback_reads')
    .values({ record_id: recordId, user_id: userId })
    .onConflict(oc => oc.columns(['record_id', 'user_id']).doUpdateSet({ read_at: sql`now()` }))
    .execute()
  await tx
    .updateTable('notifications')
    .set({ read_at: sql<Date>`now()` })
    .where('user_id', '=', userId)
    .where('app_id', '=', 'feedback')
    .where('link', '=', feedbackItemLink(recordId))
    .where('read_at', 'is', null)
    .execute()
}

// Cuts the quoted thread and signature delimiter off an emailed answer.
export function stripQuotedReply(text: string): string {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!
    const trimmed = line.trim()
    if (/^On\b.{0,200}\bwrote:\s*$/i.test(trimmed)) break
    // "On <date>, <name>" wrapped onto two lines before "wrote:".
    if (/^On\b/i.test(trimmed) && /wrote:\s*$/i.test((lines[i + 1] ?? '').trim())) break
    if (/^-{2,}\s*Original Message\s*-{2,}$/i.test(trimmed)) break
    if (/^From:\s/i.test(trimmed) && out.length > 0 && /^(Sent|Date):\s/i.test((lines[i + 1] ?? '').trim())) break
    if (trimmed === '-- ' || line === '-- ') break
    if (trimmed.startsWith('>')) continue
    out.push(line)
  }
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim()
}
