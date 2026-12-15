// A feedback item as Markdown for an AI assistant: its fields, what the person
// reported, the whole conversation with internal notes in order, the team's
// write-up, signed links to its files and its machine data, plus its fields as
// data. The item page's Copy for AI adds an action line chosen by status and
// names the person who sent it; the MCP card tool leaves out both, since the
// agent has its own instructions and needs no one's name or email address to
// work the card. The caller has already checked the item with
// `requireFeedbackItem`.

import type { Transaction } from 'kysely'
import type { Database } from '#core/server/database/schema'
import type { TenantContext } from '#tenant/server'
import type { RecordsAttachmentValue } from '#records'
import { getRecord, listComments, listRecordAttachments } from '#records/server'
import { FEEDBACK_RECORD_TYPE } from '../../app/utils/manifests/feedback'
import { listFeedbackMessages } from './feedback-messages'
import { SUBMISSION_FILES_KEY } from './feedback-items'
import { originalFeedbackParts } from './reply-email'

type Tx = Transaction<Database>

const STATUS_LABELS: Record<string, string> = {
  new: 'New', pending: 'Pending', discuss: 'Discuss', todo: 'Todo', doing: 'Doing', done: 'Done', archive: 'Archive'
}

// What to ask the assistant for, by where the item is in the workflow; Doing
// goes by its phase.
const ACTIONS: Record<string, [string, string]> = {
  new: ['Triage', 'Help me triage this feedback item and decide on next steps.'],
  pending: ['Follow up', 'We are waiting on the person who sent this. Help me decide what to do meanwhile.'],
  discuss: ['Discuss', 'Help me think this feedback through: what is unclear, what we would need to decide, and what to ask the person who sent it.'],
  todo: ['Plan', 'Help me plan the change this feedback asks for.'],
  backlog: ['Plan', 'Help me plan the change this feedback asks for.'],
  planning: ['Design & Architect', 'Help me turn this feedback into a concrete design plan.'],
  building: ['Implement', 'Help me implement the change this feedback is asking for.'],
  testing: ['Test & Validate', 'Help me verify this feedback has been addressed.'],
  done: ['Review & Document', 'Help me summarize what changed and what to tell the person who sent it.'],
  archive: ['Review', 'Help me write a short note on why this was closed.']
}

function when(d: Date | string): string {
  return new Date(d).toISOString().replace('T', ' ').slice(0, 16) + ' UTC'
}

function textField(v: unknown): string | null {
  return typeof v === 'string' && v.trim() ? v.trim() : null
}

function quote(text: string): string {
  return text.split(/\r?\n/).map(l => `> ${l}`).join('\n')
}

export interface FeedbackItemForAiOpts {
  /** The closing action line chosen by status. */
  action?: boolean
  /** The name and email address of the person who sent it. */
  submitter?: boolean
}

export interface FeedbackItemData {
  id: string
  project_id: string | null
  project: string
  title: string
  post_type: string
  status: string
  phase: string | null
  priority: string | null
  assignees: string[]
  tags: string[]
  due_date: string | null
  page_url: string | null
  description: string | null
  plan: string | null
  testing_results: string | null
  what_was_done: string | null
  files: Array<{ name: string, url: string, mime: string }>
  /** The team member who added it; null for what came in through the widget or email. */
  created_by: string | null
  created_at: string
  updated_at: string
}

export async function feedbackItemForAi(tx: Tx, ctx: TenantContext, id: string, opts: FeedbackItemForAiOpts = {}): Promise<{ text: string, item: FeedbackItemData }> {
  const showSender = opts.submitter !== false
  const record = await getRecord(tx, ctx, FEEDBACK_RECORD_TYPE, id)
  const f = record.fields as Record<string, unknown>
  const item = await tx
    .selectFrom('feedback_items as fi')
    .leftJoin('feedback_submitters as s', 's.id', 'fi.submitter_id')
    .select(['fi.submission', 'fi.meta', 'fi.source', 'fi.submitter_name', 's.name as s_name', 's.email'])
    .where('fi.record_id', '=', id)
    .executeTakeFirstOrThrow()
  const type = String(f.type ?? 'task')
  const status = record.status ?? 'new'
  const phase = typeof f.phase === 'string' ? f.phase : null
  const projectRef = f.project as { id?: string, label?: string } | null
  const project = projectRef?.label ?? 'Unknown'
  const assigneeIds = Array.isArray(f.assignee) ? f.assignee as string[] : []
  const assignees = assigneeIds.length > 0
    ? (await tx.selectFrom('users').select(['display_name', 'email']).where('id', 'in', assigneeIds).execute()).map(u => u.display_name || u.email)
    : []
  const tags = Array.isArray(f.tags) ? (f.tags as unknown[]).map(String) : []
  const submission = item.submission ?? {}
  const who = showSender ? (item.s_name || item.submitter_name) : ''
  const creator = record.createdBy
    ? await tx.selectFrom('users').select(['display_name', 'email']).where('id', '=', record.createdBy).executeTakeFirst()
    : undefined
  const createdBy = creator ? (creator.display_name || creator.email) : null

  const lines: string[] = []
  lines.push(`# [${type}] ${record.name}`, '')
  lines.push(`**Project:** ${project}`)
  lines.push(`**Status:** ${STATUS_LABELS[status] ?? status}${status === 'doing' && phase ? ` (${phase})` : ''}`)
  if (f.priority) lines.push(`**Priority:** ${String(f.priority)}`)
  if (assignees.length > 0) lines.push(`**Assignees:** ${assignees.join(', ')}`)
  if (f.due_date) lines.push(`**Due:** ${String(f.due_date)}`)
  if (tags.length > 0) lines.push(`**Tags:** ${tags.join(', ')}`)
  if (showSender && (who || item.email)) lines.push(`**From:** ${[who, item.email ? `<${item.email}>` : ''].filter(Boolean).join(' ')}`)
  if (createdBy) lines.push(`**Added by:** ${createdBy}${item.source === 'mcp' ? ' (via MCP)' : ''}`)

  const parts = originalFeedbackParts(type, submission)
  if (parts.length > 0 || submission.page_url) {
    lines.push('', '## What they reported')
    for (const p of parts) lines.push('', `**${p.label}:**`, quote(p.text))
    if (submission.page_url) lines.push('', `**Page:** ${submission.page_url}`)
    if (submission.client_context && Object.keys(submission.client_context).length > 0) {
      lines.push('', '**Device:**', '```json', JSON.stringify(submission.client_context, null, 2), '```')
    }
  }

  // The conversation and the team's notes, oldest first.
  const messages = await listFeedbackMessages(tx, id)
  const comments = (await listComments(tx, id, { limit: 200 })).items
  const thread = [
    ...messages.map(m => ({
      at: m.createdAt,
      head: m.direction === 'out' ? `${m.authorName} → ${who || 'them'} (${m.kind === 'resolution' ? 'email, marked it done' : 'email'})` : `${showSender ? m.authorName : 'The person who sent it'} (${m.via === 'link' ? 'on their feedback page' : m.via === 'email' ? 'by email' : 'in the widget'})`,
      body: m.body,
      images: m.images
    })),
    ...comments.map(c => ({ at: new Date(c.createdAt).toISOString(), head: `${c.authorName} (internal note)`, body: c.body, images: [] }))
  ].sort((a, b) => a.at.localeCompare(b.at))
  if (thread.length > 0) {
    lines.push('', '## Conversation (oldest first)')
    for (const t of thread) {
      lines.push('', `**${t.head}** · ${when(t.at)}`, quote(t.body))
      for (const a of t.images) lines.push(`- [${a.name}](${a.url}) (${a.mime})`)
    }
  }

  for (const [key, label] of [['description', 'Description'], ['plan', 'Plan'], ['testing_results', 'Testing results'], ['what_was_done', 'What was done']] as const) {
    const text = textField(f[key])
    if (text) lines.push('', `## ${label}`, text)
  }

  const files = await listRecordAttachments(tx, [id], [SUBMISSION_FILES_KEY, 'attachments'])
  const all: RecordsAttachmentValue[] = [...(files.get(id)?.get(SUBMISSION_FILES_KEY) ?? []), ...(files.get(id)?.get('attachments') ?? [])]
  if (all.length > 0) {
    lines.push('', '## Files', '_Signed links; they expire._')
    for (const a of all) lines.push(`- [${a.name}](${a.url}) (${a.mime})`)
  }

  if (opts.action !== false) {
    const [action, instructions] = ACTIONS[status === 'doing' ? (phase ?? 'backlog') : status] ?? ['Work on', 'Help me work on this feedback.']
    lines.push('', '---', '', `**Action:** ${action} — ${instructions}`)
    lines.push(`**Context Path:** \`${project} / ${(STATUS_LABELS[status] ?? status).toUpperCase()} / ${record.name}\``)
  }

  const meta = (item.meta ?? {}) as Record<string, unknown>
  if (Object.keys(meta).length > 0) {
    lines.push('', '## Machine data', '```json', JSON.stringify(meta, null, 2), '```')
  }

  return {
    text: lines.join('\n'),
    item: {
      id: record.id,
      project_id: projectRef?.id ?? null,
      project,
      title: record.name,
      post_type: type,
      status,
      phase,
      priority: f.priority ? String(f.priority) : null,
      assignees: assignees.filter((n): n is string => !!n),
      tags,
      due_date: f.due_date ? String(f.due_date) : null,
      page_url: submission.page_url ?? null,
      description: textField(f.description),
      plan: textField(f.plan),
      testing_results: textField(f.testing_results),
      what_was_done: textField(f.what_was_done),
      files: all.map(a => ({ name: a.name, url: a.url, mime: a.mime })),
      created_by: createdBy,
      created_at: record.createdAt.toISOString(),
      updated_at: record.updatedAt.toISOString()
    }
  }
}
