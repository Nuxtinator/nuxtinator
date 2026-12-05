// Copies the old board's cards into feedback items, once per card: the column
// becomes the status, what a widget submitter wrote becomes the item's
// submission, the team's replies become its conversation, and its files stay
// with what was sent. Each card is copied in its own transaction and
// marked by `feedback_items.legacy_card_id`, so a run that stops part way
// carries on where it left off. The old tables are left as they were.

import { sql, type Transaction } from 'kysely'
import type { Database } from '#core/server/database/schema'
import { listOrgScopes, withOrgScope } from '#tenant/server'
import type { RecordsFieldPatch } from '#records/server'
import type { FeedbackSubmission } from '../database/schema'
import { feedbackSystemContext } from './feedback-access'
import { createFeedbackItem, SUBMISSION_FILES_KEY } from './feedback-items'
import { httpPageUrl } from '../../app/utils/feedback-types'

type Tx = Transaction<Database>

const COLUMN_STATUS: Record<string, string> = {
  'FEEDBACK INBOX': 'new',
  'DISCUSS': 'discuss',
  'TODO': 'todo',
  'DOING': 'doing',
  'DONE': 'done',
  'ARCHIVE': 'archive'
}

const LABEL_TAGS: Record<string, string> = {
  'cant-reproduce': 'Can\'t reproduce',
  'duplicate': 'Duplicate',
  'wont-fix': 'Won\'t fix',
  'needs-info': 'Needs info',
  'confirmed': 'Confirmed'
}

const PRIORITIES: Record<string, string> = { low: 'low', medium: 'medium', high: 'high', critical: 'critical', highest: 'critical' }
const PHASES = new Set(['backlog', 'planning', 'building', 'testing'])
const TYPES = new Set(['bug', 'idea', 'feature', 'task', 'artifact'])
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

// post_meta keys the conversion turns into fields or the submission; the rest
// stay with the item as machine data.
const CONSUMED_KEYS = new Set([
  'feedback_sub_type', 'problem_description', 'suggested_fix', 'page_url', 'page_path', 'locale', 'referrer',
  'client_context', 'submitter_user_id', 'submitter_email', 'submitter_name', 'submitter_anonymous', 'submitted_at',
  'has_screenshot', 'attachment_count', 'replies', 'labels', 'phase', 'plan', 'screenshot_url', 'widget_mode',
  'priority_qualitative'
])

function str(v: unknown): string {
  return typeof v === 'string' ? v : ''
}

function dateOnly(v: unknown): string | null {
  if (v instanceof Date) return isNaN(v.getTime()) ? null : v.toISOString().slice(0, 10)
  if (typeof v === 'string' && v) return v.slice(0, 10)
  return null
}

// A stored timestamp string as a Date; Postgres' text form ("+00") included.
function validDate(v: unknown): Date | null {
  if (typeof v !== 'string' || !v) return null
  const d = new Date(v.replace(' ', 'T').replace(/([+-]\d{2})$/, '$1:00'))
  return isNaN(d.getTime()) ? null : d
}

async function existingUser(tx: Tx, id: unknown): Promise<string | null> {
  if (typeof id !== 'string' || !UUID_RE.test(id)) return null
  const row = await tx.selectFrom('users').select('id').where('id', '=', id).executeTakeFirst()
  return row?.id ?? null
}

async function convertCard(tx: Tx, orgId: string | null, cardId: string): Promise<void> {
  const card = await tx
    .selectFrom('cards as c')
    .leftJoin('columns as col', 'col.id', 'c.column_id')
    .selectAll('c')
    .select('col.name as column_name')
    .where('c.id', '=', cardId)
    .executeTakeFirst()
  if (!card || card.copied_at) return
  await tx.updateTable('cards').set({ copied_at: new Date() }).where('id', '=', cardId).execute()
  const done = await tx.selectFrom('feedback_items').select('record_id').where('legacy_card_id', '=', cardId).executeTakeFirst()
  if (done) return

  const pm = (card.post_meta ?? {}) as Record<string, unknown>
  const isWidget = card.post_type === 'feedback'
  const type = isWidget
    ? (pm.feedback_sub_type === 'idea' ? 'idea' : 'bug')
    : (TYPES.has(card.post_type) ? card.post_type : 'task')
  const status = COLUMN_STATUS[card.column_name ?? ''] ?? 'new'

  const submission: FeedbackSubmission = isWidget
    ? {
        problem_description: str(pm.problem_description),
        suggested_fix: str(pm.suggested_fix),
        page_url: httpPageUrl(str(pm.page_url)) ?? '',
        page_path: str(pm.page_path),
        locale: str(pm.locale),
        referrer: str(pm.referrer),
        client_context: (pm.client_context && typeof pm.client_context === 'object') ? pm.client_context as Record<string, unknown> : {}
      }
    : {}

  const fields: RecordsFieldPatch = { status }
  if (card.description) fields.description = card.description
  if (str(pm.plan)) fields.plan = str(pm.plan)
  if (card.testing_results) fields.testing_results = card.testing_results
  const priority = PRIORITIES[(card.priority ?? str(pm.priority_qualitative)).toLowerCase()]
  if (priority) fields.priority = priority
  if (typeof pm.phase === 'string' && PHASES.has(pm.phase)) fields.phase = pm.phase
  const tags = Array.isArray(pm.labels) ? pm.labels.map(l => LABEL_TAGS[String(l)]).filter((t): t is string => !!t) : []
  if (tags.length > 0) fields.tags = tags
  const start = dateOnly(card.start_date)
  if (start) fields.start_date = start
  const due = dateOnly(card.due_date)
  if (due) fields.due_date = due
  const assignee = await existingUser(tx, card.assignee)
  if (assignee) fields.assignee = [assignee]

  const meta: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(pm)) if (!CONSUMED_KEYS.has(k)) meta[k] = v

  const submitterUserId = isWidget ? await existingUser(tx, pm.submitter_user_id) : null
  const ctx = feedbackSystemContext(orgId)
  const { recordId } = await createFeedbackItem(tx, ctx, {
    projectId: card.project_id,
    type,
    title: card.title?.trim() || undefined,
    submission,
    submitter: isWidget ? { email: str(pm.submitter_email) || null, name: str(pm.submitter_name), userId: submitterUserId } : null,
    source: 'card',
    meta,
    fields,
    legacyCardId: card.id,
    createdAt: card.created_at
  }, { system: { actorLabel: 'Copied from the old board' } })

  const replies = Array.isArray(pm.replies) ? pm.replies as Array<Record<string, unknown>> : []
  for (const r of replies) {
    const body = str(r.message)
    if (!body) continue
    await tx.insertInto('feedback_messages').values({
      record_id: recordId,
      direction: 'out',
      author_user_id: await existingUser(tx, r.sent_by),
      author_label: str(r.sent_by_name),
      body,
      via: 'team',
      sent_to: str(r.to) || null,
      ...(validDate(r.sent_at) ? { created_at: validDate(r.sent_at)! } : {})
    }).execute()
  }

  const files = await tx
    .selectFrom('feedback_attachments')
    .selectAll()
    .where('card_id', '=', card.id)
    .orderBy('created_at', 'asc')
    .execute()
  if (files.length > 0) {
    await tx.insertInto('records_attachments').values(files.map((f, i) => ({
      record_id: recordId,
      field_key: SUBMISSION_FILES_KEY,
      storage_key: f.storage_key,
      filename: f.filename,
      mime: f.mime_type,
      size_bytes: f.size_bytes,
      sort_order: i,
      created_by: null,
      created_at: f.created_at
    }))).execute()
  }

  // The inbox orders by when an item last moved or was written about.
  await tx
    .updateTable('feedback_items')
    .set({
      last_activity_at: sql`greatest(${card.last_moved_at}::timestamptz, (select max(created_at) from feedback_messages where record_id = ${recordId}::uuid))`
    })
    .where('record_id', '=', recordId)
    .execute()
  if (status === 'done' || status === 'archive') {
    await tx.updateTable('records_entries').set({ closed_at: card.last_moved_at }).where('id', '=', recordId).execute()
  }
}

// Copies every card not yet copied, in every org. Safe to run again: a card
// is marked when copied, so deleting its item later doesn't bring it back.
export async function convertLegacyCards(): Promise<number> {
  let converted = 0
  for (const orgId of await listOrgScopes()) {
    const pending = await withOrgScope(orgId, tx => tx
      .selectFrom('cards as c')
      .select('c.id')
      .where('c.copied_at', 'is', null)
      .orderBy('c.created_at', 'asc')
      .execute())
    for (const { id } of pending) {
      try {
        await withOrgScope(orgId, tx => convertCard(tx, orgId, id))
        converted++
      } catch (err) {
        console.error(`[feedback] could not copy card ${id} to a feedback item:`, err)
      }
    }
  }
  return converted
}
