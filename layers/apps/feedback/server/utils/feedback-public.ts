// A submitter's own page, reached by the private link in every email they get:
// their open feedback across the org's projects, what they wrote, and the
// conversation with the team. Nothing internal (notes, assignees, tags,
// plans, the team's own title) is ever read here. Done and Archive close an
// item, which takes it off the page, unless the team's message to them marked
// it done: then it stays as finished for FINISHED_DAYS after it closed.

import { sql, type Transaction } from 'kysely'
import type { H3Event } from 'h3'
import type { Database } from '#core/server/database/schema'
import { withRecordOrgContext } from '#tenant/server'
import { FEEDBACK_RECORD_TYPE } from '../../app/utils/manifests/feedback'
import type { FeedbackSubmission } from '../database/schema'
import { listRecordAttachments } from '#records/server'
import { feedbackHeadline, hashFeedbackToken, LINK_TOKEN_RE, messageFilesKey, SUBMISSION_FILES_KEY } from './feedback-items'
import { renderFeedbackNote } from './feedback-note'

type Tx = Transaction<Database>

// What the person sees for each open status.
const PUBLIC_STATUS: Record<string, string> = {
  new: 'Received',
  pending: 'Waiting for your reply',
  discuss: 'Being discussed',
  todo: 'Planned',
  doing: 'In progress',
  done: 'Done',
  archive: 'Closed'
}

const FINISHED_DAYS = 30

const TYPE_LABEL: Record<string, string> = { bug: 'Problem', idea: 'Idea', feature: 'Idea', task: 'Request', artifact: 'Request' }

export interface PublicFeedbackMessage {
  id: string
  fromTeam: boolean
  author: string
  body: string
  /** `resolution`: the team's message that marked it done. */
  kind: 'message' | 'resolution'
  /** The message as safe HTML, when the team wrote it as rich text. */
  html: string | null
  createdAt: string
}

export interface PublicFeedbackItem {
  id: string
  heading: string
  type: string
  typeLabel: string
  status: string
  statusLabel: string
  projectName: string
  submittedAt: string
  /** Closed, and on the page only because the team's message marked it done. */
  finished: boolean
  submission: Pick<FeedbackSubmission, 'problem_description' | 'suggested_fix' | 'page_url'>
  /** The images they sent with it, as signed links. */
  images: Array<{ id: string, name: string, url: string }>
  messages: PublicFeedbackMessage[]
}

export interface PublicFeedbackPage {
  name: string
  appName: string
  /** The organisation the feedback went to; null in a single-tenant deploy. */
  orgName: string | null
  items: PublicFeedbackItem[]
}

// Runs `fn` in the org of the submitter the link belongs to. 404 for an
// unknown, revoked or malformed link.
export async function withSubmitterLink<T>(
  event: H3Event,
  token: string,
  fn: (tx: Tx, submitter: { id: string, name: string, email: string | null }, orgId: string | null) => Promise<T>
): Promise<T> {
  const notFound = 'This link is no longer valid.'
  if (!LINK_TOKEN_RE.test(token)) throw createError({ statusCode: 404, statusMessage: notFound })
  const hash = hashFeedbackToken(token)
  return await withRecordOrgContext(event, {
    table: 'feedback_submitters',
    id: hash,
    idColumn: 'link_hash',
    validateUuid: false,
    appId: 'feedback',
    notFoundMessage: notFound
  }, async (tx) => {
    const submitter = await tx
      .selectFrom('feedback_submitters')
      .select(['id', 'name', 'email'])
      .where('link_hash', '=', hash)
      .executeTakeFirst()
    if (!submitter) throw createError({ statusCode: 404, statusMessage: notFound })
    return await fn(tx, submitter, await currentOrgId(tx))
  })
}

export async function currentOrgId(tx: Tx): Promise<string | null> {
  const row = await sql<{ org: string | null }>`select nullif(current_setting('app.current_org', true), '') as org`.execute(tx)
  return row.rows[0]?.org ?? null
}

async function currentOrgName(tx: Tx): Promise<string | null> {
  const orgId = await currentOrgId(tx)
  if (!orgId) return null
  const row = await sql<{ name: string }>`select name from orgs where id = ${orgId}::uuid`.execute(tx)
  return row.rows[0]?.name ?? null
}

// The submitter's items on their page, newest activity first: the open ones,
// and the recently finished ones the team told them about.
async function listedItems(tx: Tx, submitterId: string, onlyId?: string) {
  return await tx
    .selectFrom('feedback_items as fi')
    .innerJoin('records_entries as re', 're.id', 'fi.record_id')
    .leftJoin('projects as p', join => join.on(sql<boolean>`p.id::text = re.data->>'project'`))
    .select(['fi.record_id', 'fi.submission', 'fi.last_activity_at', 're.status', 're.data', 're.created_at', 're.closed_at', 'p.name as project_name'])
    .where('fi.submitter_id', '=', submitterId)
    .where('re.record_type', '=', FEEDBACK_RECORD_TYPE)
    .where(eb => eb.or([
      eb('re.closed_at', 'is', null),
      eb.and([
        eb('re.closed_at', '>', sql<Date>`now() - make_interval(days => ${FINISHED_DAYS})`),
        eb.exists(eb
          .selectFrom('feedback_messages as rm')
          .select('rm.id')
          .whereRef('rm.record_id', '=', 'fi.record_id')
          .where('rm.kind', '=', 'resolution'))
      ])
    ]))
    .$if(!!onlyId, qb => qb.where('fi.record_id', '=', onlyId!))
    .orderBy('fi.last_activity_at', 'desc')
    .limit(100)
    .execute()
}

/** The item is on the submitter's page, so they can answer it there. */
export async function isListedItemOf(tx: Tx, submitterId: string, recordId: string): Promise<boolean> {
  return (await listedItems(tx, submitterId, recordId)).length > 0
}

export async function loadPublicFeedbackPage(tx: Tx, submitter: { id: string, name: string }): Promise<PublicFeedbackPage> {
  const rows = await listedItems(tx, submitter.id)
  const ids = rows.map(r => r.record_id)
  const messages = ids.length > 0
    ? await tx
        .selectFrom('feedback_messages as m')
        .leftJoin('users as u', 'u.id', 'm.author_user_id')
        .select(['m.id', 'm.record_id', 'm.direction', 'm.author_label', 'm.body', 'm.markdown', 'm.kind', 'm.created_at', 'u.display_name'])
        .where('m.record_id', 'in', ids)
        .orderBy('m.created_at', 'asc')
        .execute()
    : []
  const rich = messages.filter(m => m.markdown !== null)
  const richFiles = await listRecordAttachments(tx, [...new Set(rich.map(m => m.record_id))], rich.map(m => messageFilesKey(m.id)))
  const byItem = new Map<string, PublicFeedbackMessage[]>()
  for (const m of messages) {
    let html: string | null = null
    if (m.markdown !== null) {
      const urls = new Map((richFiles.get(m.record_id)?.get(messageFilesKey(m.id)) ?? []).map(f => [f.id, f.url]))
      html = renderFeedbackNote(m.markdown, id => urls.get(id) ?? null).html
    }
    const list = byItem.get(m.record_id) ?? []
    list.push({
      id: m.id,
      fromTeam: m.direction === 'out',
      author: m.direction === 'out' ? (m.display_name || m.author_label || 'The team') : 'You',
      body: m.body,
      kind: m.kind,
      html,
      createdAt: m.created_at.toISOString()
    })
    byItem.set(m.record_id, list)
  }
  const files = await listRecordAttachments(tx, ids, [SUBMISSION_FILES_KEY])

  return {
    name: submitter.name,
    appName: String(useRuntimeConfig().public?.appName || ''),
    orgName: await currentOrgName(tx),
    items: rows.map((r) => {
      const type = String((r.data as Record<string, unknown>).type ?? 'bug')
      const submission = r.submission ?? {}
      const hasWords = !!(submission.problem_description || submission.suggested_fix)
      return {
        id: r.record_id,
        heading: hasWords ? feedbackHeadline(type, submission) : 'Your feedback',
        type,
        typeLabel: TYPE_LABEL[type] ?? 'Feedback',
        status: r.status ?? 'new',
        statusLabel: PUBLIC_STATUS[r.status ?? 'new'] ?? 'Open',
        projectName: r.project_name ?? '',
        submittedAt: r.created_at.toISOString(),
        finished: r.closed_at !== null,
        submission: {
          problem_description: submission.problem_description ?? '',
          suggested_fix: submission.suggested_fix ?? '',
          page_url: submission.page_url ?? ''
        },
        images: (files.get(r.record_id)?.get(SUBMISSION_FILES_KEY) ?? [])
          .filter(f => f.mime.startsWith('image/'))
          .map(f => ({ id: f.id, name: f.name, url: f.url })),
        messages: byItem.get(r.record_id) ?? []
      }
    })
  }
}
