// Feedback items: creating one, the people who send them, and the two secret
// tokens around them.
//
// A submitter (one per email address in an org) has a private link to their
// own page, which lists their open feedback and its conversation. An item has
// a reply token, used as `feedback+<token>@<domain>` so an emailed answer finds
// its way back. Both tokens are random; the database keeps a hash to look them
// up by and the token encrypted, since every message re-sends the link.

import { createHash, randomBytes } from 'node:crypto'
import { sql, type Transaction } from 'kysely'
import type { Database } from '#core/server/database/schema'
import type { TenantContext } from '#tenant/server'
import { decryptSecret, encryptSecret } from '#core/server/utils/secret-crypto'
import { getSiteUrl } from '#core/server/utils/site-url'
import { applyFieldPatch, type ApplyFieldPatchOpts, type RecordsFieldPatch } from '#records/server'
import { FEEDBACK_RECORD_TYPE } from '../../app/utils/manifests/feedback'
import type { FeedbackItemsTable, FeedbackSubmission } from '../database/schema'

type Tx = Transaction<Database>

export function hashFeedbackToken(raw: string): string {
  return createHash('sha256').update(raw).digest('hex')
}

const BASE32 = 'abcdefghijklmnopqrstuvwxyz234567'

// Lowercase base32: an email local part may lose its case on the way back.
function base32(buf: Buffer): string {
  let bits = 0
  let value = 0
  let out = ''
  for (const byte of buf) {
    value = (value << 8) | byte
    bits += 8
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31]
      bits -= 5
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31]
  return out
}

function newToken(raw: string) {
  return { raw, hash: hashFeedbackToken(raw), ciphertext: encryptSecret(raw) }
}

// Where the files a person sends with their feedback are kept among the
// record's attachments: apart from the team's Files field, so they show with
// what was sent and not as the team's notes.
export const SUBMISSION_FILES_KEY = 'feedback:submission'

// Where the pictures in a message the team sent are kept, apart from the
// record's other files.
export const MESSAGE_FILES_PREFIX = 'feedback:message:'
export const messageFilesKey = (messageId: string) => `${MESSAGE_FILES_PREFIX}${messageId}`
// The pictures in an item's saved reply draft.
export const DRAFT_FILES_KEY = 'feedback:draft'

export const REPLY_TOKEN_RE = /^[a-z2-7]{26}$/
export const LINK_TOKEN_RE = /^[A-Za-z0-9_-]{43}$/

export function submitterLinkUrl(rawToken: string): string {
  return `${getSiteUrl()}/feedback/updates/${rawToken}`
}

// A file the team sent the person, opened through their link: the link in an
// email outlives the storage's own signed links.
export function submitterFileUrl(rawToken: string, fileId: string): string {
  return `${getSiteUrl()}/api/feedback/public/${rawToken}/files/${fileId}`
}

export async function submitterToken(tx: Tx, submitterId: string): Promise<string | null> {
  const row = await tx.selectFrom('feedback_submitters').select('link_ciphertext').where('id', '=', submitterId).executeTakeFirst()
  return row ? decryptSecret(row.link_ciphertext) : null
}

// The submitter's page, for emails and for the team to copy.
export async function submitterLink(tx: Tx, submitterId: string): Promise<string | null> {
  const token = await submitterToken(tx, submitterId)
  return token ? submitterLinkUrl(token) : null
}

// A new link for the submitter; the old one stops working.
export async function rotateSubmitterLink(tx: Tx, submitterId: string): Promise<string> {
  const token = newToken(randomBytes(32).toString('base64url'))
  await tx
    .updateTable('feedback_submitters')
    .set({ link_hash: token.hash, link_ciphertext: token.ciphertext, updated_at: sql`now()` })
    .where('id', '=', submitterId)
    .execute()
  return submitterLinkUrl(token.raw)
}

// The item's reply token, made on first use.
export async function itemReplyToken(tx: Tx, recordId: string): Promise<string> {
  const row = await tx
    .selectFrom('feedback_items')
    .select('reply_ciphertext')
    .where('record_id', '=', recordId)
    .forUpdate()
    .executeTakeFirst()
  if (!row) throw createError({ statusCode: 404, statusMessage: 'Feedback not found' })
  if (row.reply_ciphertext) return decryptSecret(row.reply_ciphertext)
  const token = newToken(base32(randomBytes(16)))
  await tx
    .updateTable('feedback_items')
    .set({ reply_hash: token.hash, reply_ciphertext: token.ciphertext })
    .where('record_id', '=', recordId)
    .execute()
  return token.raw
}

export interface SubmitterInput {
  email?: string | null
  name?: string | null
  userId?: string | null
}

// A team member's account as the sender of an item they add, so a teammate can answer them.
export async function accountAsSubmitter(tx: Tx, userId: string): Promise<SubmitterInput | null> {
  const user = await tx.selectFrom('users').select(['email', 'display_name']).where('id', '=', userId).executeTakeFirst()
  return user ? { email: user.email, name: user.display_name, userId } : null
}

// The submitter row for an email address (or, without one, a signed-in user),
// made on first sight. Null when there's nothing to know them by. A signed-in
// person's latest name wins; an address typed into the form isn't checked, so
// a name given with it only fills a blank one.
export async function ensureSubmitter(tx: Tx, input: SubmitterInput): Promise<string | null> {
  const email = input.email?.trim().toLowerCase() || null
  const userId = input.userId || null
  const name = input.name?.trim().slice(0, 100) || ''
  if (!email && !userId) return null

  const find = () => tx
    .selectFrom('feedback_submitters')
    .select(['id', 'name', 'user_id'])
    .$if(!!email, qb => qb.where(sql<boolean>`lower(email) = ${email}`))
    .$if(!email, qb => qb.where('user_id', '=', userId!).where('email', 'is', null))
    .orderBy('created_at', 'asc')
    .executeTakeFirst()

  const existing = await find()
  if (existing) {
    const updates: Record<string, unknown> = {}
    if (name && name !== existing.name && (userId || !existing.name)) updates.name = name
    if (userId && existing.user_id !== userId) updates.user_id = userId
    if (Object.keys(updates).length > 0) {
      await tx.updateTable('feedback_submitters').set({ ...updates, updated_at: sql`now()` }).where('id', '=', existing.id).execute()
    }
    return existing.id
  }

  const token = newToken(randomBytes(32).toString('base64url'))
  const inserted = await tx
    .insertInto('feedback_submitters')
    .values({ email, name, user_id: userId, link_hash: token.hash, link_ciphertext: token.ciphertext })
    .onConflict(oc => oc.doNothing())
    .returning('id')
    .executeTakeFirst()
  if (inserted) return inserted.id
  // Another request made the same person first.
  return (await find())?.id ?? null
}

// The headline an item starts with: the first sentence of the idea for an
// idea, of the problem for anything else, cut to about one line. The person's
// full words show under it.
export function feedbackHeadline(type: string, submission: FeedbackSubmission): string {
  const primary = type === 'idea'
    ? submission.suggested_fix || submission.problem_description
    : submission.problem_description || submission.suggested_fix
  const line = (primary ?? '').split(/\r?\n/).map(s => s.trim()).find(Boolean) ?? ''
  if (!line) return 'Untitled feedback'
  const sentence = line.match(/^.+?[.!?](?=\s|$)/)?.[0] ?? line
  return sentence.length > 90 ? `${sentence.slice(0, 89).replace(/\s+\S*$/, '').trimEnd()}…` : sentence
}

export interface NewFeedbackItem {
  projectId: string
  type: string
  /** Defaults to the headline of what the person wrote. */
  title?: string
  submission?: FeedbackSubmission
  submitter?: SubmitterInput | null
  source: FeedbackItemsTable['source']
  meta?: Record<string, unknown>
  /** Other record fields to set (description, plan, priority, status, tags, …). */
  fields?: RecordsFieldPatch
  legacyCardId?: string
  createdAt?: Date
}

// Creates the item's record and its feedback row. `opts` are the records
// write options: `system` for writes no person made.
export async function createFeedbackItem(
  tx: Tx,
  ctx: TenantContext,
  item: NewFeedbackItem,
  opts: ApplyFieldPatchOpts
): Promise<{ recordId: string, submitterId: string | null }> {
  // Every item names who it came from: the person who sent it, or the team member who added it.
  if (!item.submitter && opts.system && !item.legacyCardId) throw new Error('A feedback item needs a submitter or a creator')
  const submission = item.submission ?? {}
  const submitterId = item.submitter ? await ensureSubmitter(tx, item.submitter) : null
  const title = item.title?.trim() || feedbackHeadline(item.type, submission)
  const record = await applyFieldPatch(tx, ctx, FEEDBACK_RECORD_TYPE, null, {
    ...item.fields,
    name: title,
    type: item.type,
    project: item.projectId,
    ...(submitterId && opts.system ? { submitter: submitterId } : {})
  }, opts)
  // From is read-only to a person's patch, so their own item gets its sender written directly.
  if (submitterId && !opts.system) {
    await tx.updateTable('records_entries').set({ data: sql`jsonb_set(data, '{submitter}', to_jsonb(${submitterId}::text))` }).where('id', '=', record.id).execute()
  }
  if (item.createdAt) {
    await tx.updateTable('records_entries').set({ created_at: item.createdAt }).where('id', '=', record.id).execute()
  }
  await tx
    .insertInto('feedback_items')
    .values({
      record_id: record.id,
      submitter_id: submitterId,
      submitter_name: item.submitter?.name?.trim().slice(0, 100) ?? '',
      submission,
      meta: item.meta ?? {},
      source: item.source,
      legacy_card_id: item.legacyCardId ?? null,
      // A new submission is unread until someone on the team opens it.
      ...(item.source === 'widget' ? { last_inbound_at: sql`now()` } : {}),
      ...(item.createdAt ? { created_at: item.createdAt, last_activity_at: item.createdAt } : {})
    })
    .execute()
  return { recordId: record.id, submitterId }
}

// Bumps an item's last activity, which orders the inbox.
export async function touchFeedbackItem(tx: Tx, recordId: string, opts: { inbound?: boolean } = {}): Promise<void> {
  await tx
    .updateTable('feedback_items')
    .set({ last_activity_at: sql`now()`, ...(opts.inbound ? { last_inbound_at: sql`now()` } : {}) })
    .where('record_id', '=', recordId)
    .execute()
}
