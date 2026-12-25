// MCP tool definitions for the feedback layer.
//
// Read tools use scope `feedback.read`; write tools use `feedback.write`.
// Every tool takes an optional `org` slug and runs inside
// `withOrgPermission(event, { appId, org }, scope, ...)` from `#tenant/server`,
// the same handler the web routes use: it signs the bearer in, requires the
// tool's scope on the token and in the user's permissions for the org, and
// in multi mode resolves the org (the `org` input, else the `X-Active-Org`
// header on the MCP HTTP request, else the user's only org), enforces
// membership, and sets the `app.current_org` GUC.
//
// Cards are feedback items (records of the `feedback` type), and a card's
// column is the item's status. The column names agents already use still
// work: FEEDBACK INBOX (new) holds untriaged intake — new findings, ideas, and
// feature requests land there. PENDING waits on a reply from the person who
// sent it. DISCUSS holds cards that have been read but need more conversation
// or a decision first. TODO is the approved queue (a human moves a card there
// to green-light it). DOING is in progress, DONE is finished, and ARCHIVE
// holds rejected / deferred / accepted-as-is items.

import { z } from 'zod'
import { sql, type Kysely, type Transaction } from 'kysely'
import { defineMcpTool, mcpError, mcpLog } from '#mcp-layer'
import type { Database as CoreDatabase } from '#core/server/database/schema'
import { withOrgPermission, type TenantContext } from '#tenant/server'
import { resolveTeamNames, setContainerTeams, teamVisible } from '#core/server/utils/team-access'
import { applyFieldPatch, getRecord, requireRecordType, requireTypePermission, visibleRecordIds, type RecordsFieldPatch } from '#records/server'
import { FEEDBACK_RECORD_TYPE } from '../app/utils/manifests/feedback'
import {
  assertFeedbackProjectAccess,
  getFeedbackTeamScope,
  withFeedbackProjectTeams
} from '../server/utils/project-teams'
import { accountAsSubmitter, createFeedbackItem } from '../server/utils/feedback-items'
import { requireFeedbackItem } from '../server/utils/feedback-item-access'
import { MESSAGE_CAP, sendFeedbackMessage } from '../server/utils/feedback-messages'
import { saveFeedbackDraft } from '../server/utils/feedback-drafts'
import { feedbackItemForAi } from '../server/utils/feedback-ai-context'

// The mcp-audit layer types its executor as `Kysely<CoreDatabase>` (core-only
// schema), while feedback-layer transactions carry the augmented Database
// type. Structurally identical at runtime; the cast is a TS-side bridge.
function asAuditExecutor(tx: unknown): Kysely<CoreDatabase> {
  return tx as Kysely<CoreDatabase>
}

// Org slug selecting which org the tool runs in. Optional so clients pinned
// to one org via a fixed `X-Active-Org` header keep working unchanged.
const orgInput = z.string().min(1).max(64).optional()
  .describe('Org slug to operate in. Defaults to the X-Active-Org header sent by the client.')

function textResult(text: string, structured?: Record<string, unknown>) {
  return {
    content: [{ type: 'text' as const, text }],
    ...(structured ? { structuredContent: structured } : {})
  }
}

type Tx = Transaction<CoreDatabase>

// Status keys in board order, with the column name tools speak.
const COLUMNS = [
  { status: 'new', name: 'FEEDBACK INBOX' },
  { status: 'pending', name: 'PENDING' },
  { status: 'discuss', name: 'DISCUSS' },
  { status: 'todo', name: 'TODO' },
  { status: 'doing', name: 'DOING' },
  { status: 'done', name: 'DONE' },
  { status: 'archive', name: 'ARCHIVE' }
] as const

// A column name (or status key) to its status. Errors list the names so a
// mistyped column is self-correcting for the calling model.
function resolveStatus(name: string): string {
  const n = name.trim().toLowerCase()
  const match = COLUMNS.find(c => c.name.toLowerCase() === n || c.status === n || (n === 'inbox' && c.status === 'new'))
  if (!match) {
    throw createError({
      statusCode: 404,
      statusMessage: `Column "${name}" not found. Available: ${COLUMNS.map(c => c.name).join(', ')}`
    })
  }
  return match.status
}

function columnName(status: string | null): string {
  return COLUMNS.find(c => c.status === status)?.name ?? (status ?? '').toUpperCase()
}

const PRIORITIES = ['low', 'medium', 'high', 'critical'] as const
const POST_TYPES = ['task', 'feature', 'bug', 'artifact', 'feedback'] as const

// post_meta keys that are fields of the item; the rest stay as machine data.
const META_FIELDS = new Set(['plan', 'testing_results', 'what_was_done', 'phase'])

function splitPostMeta(meta: Record<string, unknown>): { fields: RecordsFieldPatch, rest: Record<string, unknown> } {
  const fields: RecordsFieldPatch = {}
  const rest: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(meta)) {
    if (META_FIELDS.has(k)) fields[k] = v
    else rest[k] = v
  }
  return { fields, rest }
}

async function requireFeedbackRecords(tx: Tx, ctx: TenantContext, action: 'read' | 'create'): Promise<void> {
  await requireRecordType(tx, FEEDBACK_RECORD_TYPE, ctx)
  await requireTypePermission(tx, ctx, FEEDBACK_RECORD_TYPE, action)
}

// ─── Read tools ─────────────────────────────────────────────────────────────

export const listProjectsTool = defineMcpTool({
  name: 'feedback_list_projects',
  title: 'List Boards',
  description: 'List feedback projects (boards) in the active org, plus the columns (statuses) in workflow order. Call this first to get the project_id and column names other feedback tools need.',
  appId: 'feedback',
  scope: 'feedback.read',
  input: z.object({ org: orgInput }).strict(),
  handler: async (input, ctx) => {
    return await withOrgPermission(ctx.event, { appId: 'feedback', org: input.org }, 'feedback.read', async (tx, tctx) => {
      const scope = await getFeedbackTeamScope(ctx.event, tx, tctx)
      const projects = await withFeedbackProjectTeams(tx, await tx
        .selectFrom('projects')
        .select(['id', 'name', 'description', 'visibility', 'created_at'])
        .where(teamVisible(scope, 'projects'))
        .orderBy('created_at', 'asc')
        .execute())
      return textResult(`${projects.length} project(s), ${COLUMNS.length} column(s)`, {
        projects: projects.map(p => ({
          id: p.id,
          name: p.name,
          description: p.description,
          visibility: p.visibility,
          teams: p.teams.map(t => t.name),
          created_at: p.created_at.toISOString()
        })),
        columns: COLUMNS.map((c, i) => ({ name: c.name, status: c.status, position: i + 1 }))
      })
    })
  }
})

export const listCardsTool = defineMcpTool({
  name: 'feedback_list_cards',
  title: 'List Cards',
  description: 'List cards in the active org, optionally filtered to one project and/or one column (by name, e.g. "TODO"). Cards in PENDING wait on a reply from the person who sent them; cards in DISCUSS need more conversation or a decision before work starts; cards in TODO are approved and waiting to be worked; cards in ARCHIVE were rejected, deferred, or accepted as-is. Each card is a summary; feedback_get_card reads one in full, with its conversation and screenshots.',
  appId: 'feedback',
  scope: 'feedback.read',
  input: z.object({
    org: orgInput,
    project_id: z.string().uuid().optional(),
    column: z.string().min(1).optional(),
    limit: z.number().int().min(1).max(200).optional()
  }).strict(),
  handler: async (input, ctx) => {
    return await withOrgPermission(ctx.event, { appId: 'feedback', org: input.org }, 'feedback.read', async (tx, tctx) => {
      await requireFeedbackRecords(tx, tctx, 'read')
      const scope = await getFeedbackTeamScope(ctx.event, tx, tctx)
      if (input.project_id) await assertFeedbackProjectAccess(tx, scope, input.project_id)
      const status = input.column ? resolveStatus(input.column) : null
      const rows = await tx
        .selectFrom('records_entries as re')
        .leftJoin('feedback_items as fi', 'fi.record_id', 're.id')
        .innerJoin('projects as p', join => join.on(sql<boolean>`p.id::text = re.data->>'project'`))
        .select(['re.id', 're.name', 're.status', 're.data', 're.created_at', 're.updated_at', 'p.id as project_id', 'fi.meta', 'fi.submission'])
        .where('re.record_type', '=', FEEDBACK_RECORD_TYPE)
        .where(teamVisible(scope, 'projects', 'p'))
        .$if(!!input.project_id, qb => qb.where('p.id', '=', input.project_id!))
        .$if(!!status, qb => qb.where('re.status', '=', status!))
        .orderBy(sql`array_position(array['new','pending','discuss','todo','doing','done','archive'], re.status)`)
        .orderBy(sql`coalesce(fi.last_activity_at, re.updated_at)`, 'desc')
        .limit(input.limit ?? 100)
        .execute()
      const visible = await visibleRecordIds(tx, tctx, rows.map(r => r.id))
      const shown = rows.filter(r => visible.has(r.id))
      const records = new Map((await Promise.all(shown.map(r => getRecord(tx, tctx, FEEDBACK_RECORD_TYPE, r.id)))).map(r => [r.id, r]))
      const cards = shown.map((r) => {
        const fields = records.get(r.id)!.fields
        const data = r.data as Record<string, unknown>
        const submission = (r.submission ?? {}) as Record<string, string | undefined>
        return {
          id: r.id,
          project_id: r.project_id,
          title: r.name,
          post_type: data.type ?? 'task',
          priority: fields.priority ?? null,
          column: columnName(r.status),
          status: r.status,
          description: fields.description ?? null,
          post_meta: {
            ...((r.meta ?? {}) as Record<string, unknown>),
            ...(fields.plan ? { plan: fields.plan } : {}),
            ...(fields.testing_results ? { testing_results: fields.testing_results } : {}),
            ...(fields.what_was_done ? { what_was_done: fields.what_was_done } : {}),
            ...(fields.phase ? { phase: fields.phase } : {}),
            ...(Array.isArray(fields.tags) && fields.tags.length > 0 ? { tags: fields.tags } : {}),
            ...(submission.problem_description ? { problem_description: submission.problem_description } : {}),
            ...(submission.suggested_fix ? { suggested_fix: submission.suggested_fix } : {}),
            ...(submission.page_url ? { page_url: submission.page_url } : {})
          },
          created_at: r.created_at.toISOString(),
          updated_at: r.updated_at.toISOString()
        }
      })
      return textResult(`${cards.length} card(s)`, { cards })
    })
  }
})

export const getCardTool = defineMcpTool({
  name: 'feedback_get_card',
  title: 'Read Card',
  description: 'Read one card in full, as Markdown: its fields, what the person who sent it wrote, the page and device it came from, the conversation with them and the team\'s internal notes (oldest first), the Description, Plan, Testing results and What was done, and links to the screenshots and files sent with it or added to it. The person who sent it is not named. The card\'s fields (Description, Plan, Testing results and What was done included) and file links also come back as data, with its column, and the whole Markdown as `markdown`. The file links are signed and work for at least 18 hours without signing in; open one to see the picture. feedback_list_cards shows only a summary of each card.',
  appId: 'feedback',
  scope: 'feedback.read',
  readOnly: true,
  input: z.object({
    org: orgInput,
    card_id: z.string().uuid()
  }).strict(),
  handler: async (input, ctx) => {
    try {
      const { text, item } = await withOrgPermission(ctx.event, { appId: 'feedback', org: input.org }, 'feedback.read', async (tx, tctx) => {
        await requireFeedbackItem(ctx.event, tx, tctx, input.card_id)
        return await feedbackItemForAi(tx, tctx, input.card_id, { action: false, submitter: false })
      })
      // Clients that read only structuredContent skip the text, so the Markdown is in the data too.
      return textResult(text, { ...item, column: columnName(item.status), markdown: text })
    } catch (err) {
      return mcpError(err)
    }
  }
})

// ─── Write tools ────────────────────────────────────────────────────────────

export const createProjectTool = defineMcpTool({
  name: 'feedback_create_project',
  title: 'Create Board',
  description: 'Create a feedback project (board) in the active org. Every board uses the same FEEDBACK INBOX / PENDING / DISCUSS / TODO / DOING / DONE / ARCHIVE workflow. Board names are not unique — call feedback_list_projects first and reuse the existing board rather than creating a near-duplicate. Returns the project_id that feedback_create_card and feedback_list_cards need. `teams` (team names, as feedback_list_projects shows them) limits the board to those teams; omit it for a board everyone in the org sees.',
  appId: 'feedback',
  scope: 'feedback.write',
  input: z.object({
    org: orgInput,
    name: z.string().trim().min(1).max(200),
    description: z.string().max(2000).optional(),
    post_meta: z.record(z.string(), z.unknown()).optional(),
    teams: z.array(z.string().trim().min(1).max(80)).min(1).max(20).optional()
  }).strict(),
  handler: async (input, ctx) => {
    try {
      const result = await withOrgPermission(ctx.event, { appId: 'feedback', org: input.org }, 'feedback.write', async (tx, tctx) => {
        const project = await tx
          .insertInto('projects')
          .values({
            name: input.name,
            description: input.description ?? null,
            post_meta: (input.post_meta ?? {}) as Record<string, any>
          })
          .returning(['id', 'name', 'description'])
          .executeTakeFirstOrThrow()

        let teams: string[] = []
        if (input.teams) {
          const scope = await getFeedbackTeamScope(ctx.event, tx, tctx)
          const teamIds = await resolveTeamNames(tx, scope, input.teams)
          await setContainerTeams(tx, scope, 'projects', project.id, { visibility: 'teams', teamIds })
          teams = (await withFeedbackProjectTeams(tx, [project]))[0]!.teams.map(t => t.name)
        }

        await mcpLog('CREATE', 'projects', project.id, ctx, {
          name: project.name,
          teams
        }, asAuditExecutor(tx))

        return {
          id: project.id,
          name: project.name,
          description: project.description,
          visibility: input.teams ? 'teams' : 'org',
          teams
        }
      })
      return textResult(`Created project "${result.name}" (${result.id})`, result)
    } catch (err) {
      return mcpError(err)
    }
  }
})

export const createCardTool = defineMcpTool({
  name: 'feedback_create_card',
  title: 'Create Card',
  description: 'Create a card on a project board in the active org. The card is from the person you act for: they become its sender, so a teammate can answer them in its conversation. New findings/ideas belong in the default FEEDBACK INBOX column for human triage — only target another column when explicitly asked. Start the description with a "## What happens" section in plain behavior-first language a teammate can read without opening code (when someone does X, Y goes wrong — instead of Z; no function names or jargon there), then "## Why it matters", then "## Technical detail" with file:line evidence. Put the proposed fix as concrete steps in post_meta.plan (not in the description); use post_meta for machine data too (repo, branch, file, line, category, dedupe_key).',
  appId: 'feedback',
  scope: 'feedback.write',
  input: z.object({
    org: orgInput,
    project_id: z.string().uuid(),
    title: z.string().min(1).max(500),
    description: z.string().max(20000).optional(),
    post_type: z.enum(POST_TYPES).optional(),
    priority: z.enum(PRIORITIES).optional(),
    column: z.string().min(1).optional(),
    post_meta: z.record(z.string(), z.unknown()).optional()
  }).strict(),
  handler: async (input, ctx) => {
    try {
      const result = await withOrgPermission(ctx.event, { appId: 'feedback', org: input.org }, 'feedback.write', async (tx, tctx) => {
        await requireFeedbackRecords(tx, tctx, 'create')
        await assertFeedbackProjectAccess(tx, await getFeedbackTeamScope(ctx.event, tx, tctx), input.project_id)
        const status = resolveStatus(input.column ?? 'FEEDBACK INBOX')
        const { fields, rest } = splitPostMeta(input.post_meta ?? {})
        // `feedback` was the widget's card type; on an item that's a bug report.
        const type = input.post_type === 'feedback' ? 'bug' : (input.post_type ?? 'task')
        const { recordId } = await createFeedbackItem(tx, tctx, {
          projectId: input.project_id,
          type,
          title: input.title.trim(),
          submitter: await accountAsSubmitter(tx, tctx.userId),
          source: 'mcp',
          meta: rest,
          fields: {
            ...fields,
            status,
            ...(input.description ? { description: input.description } : {}),
            ...(input.priority ? { priority: input.priority } : {})
          }
        }, { sharing: 'ask' })
        await mcpLog('CREATE', 'feedback_items', recordId, ctx, {
          title: input.title.trim(),
          post_type: type,
          project_id: input.project_id,
          column: columnName(status)
        }, asAuditExecutor(tx))
        return { id: recordId, column: columnName(status) }
      })
      return textResult(`Created card ${result.id} in ${result.column}`, result)
    } catch (err) {
      return mcpError(err)
    }
  }
})

export const moveCardTool = defineMcpTool({
  name: 'feedback_move_card',
  title: 'Move Card',
  description: 'Move a card to another column by name. Typical agent flow: pick a card from TODO, move it to DOING while working on it, then to DONE when finished. Leave triage moves (into PENDING, DISCUSS, TODO or ARCHIVE) to humans unless instructed.',
  appId: 'feedback',
  scope: 'feedback.write',
  input: z.object({
    org: orgInput,
    card_id: z.string().uuid(),
    column: z.string().min(1)
  }).strict(),
  handler: async (input, ctx) => {
    try {
      const result = await withOrgPermission(ctx.event, { appId: 'feedback', org: input.org }, 'feedback.write', async (tx, tctx) => {
        await requireFeedbackItem(ctx.event, tx, tctx, input.card_id, 'update')
        const status = resolveStatus(input.column)
        const record = await applyFieldPatch(tx, tctx, FEEDBACK_RECORD_TYPE, input.card_id, { status }, { sharing: 'ask' })
        await mcpLog('UPDATE', 'feedback_items', input.card_id, ctx, {
          moved_to_column: columnName(status)
        }, asAuditExecutor(tx))
        return { id: record.id, title: record.name, column: columnName(status) }
      })
      return textResult(`Moved "${result.title}" to ${result.column}`, result)
    } catch (err) {
      return mcpError(err)
    }
  }
})

export const updateCardTool = defineMcpTool({
  name: 'feedback_update_card',
  title: 'Update Card',
  description: 'Update a card\'s title, description, priority, or post_meta. Use append_description to add to the description without overwriting the original text. post_meta_merge shallow-merges keys into the existing post_meta; its plan, testing_results, what_was_done and phase keys set those fields of the card. what_was_done is the team\'s record of how the card was resolved (the change, commit, PR or release); only the team sees it.',
  appId: 'feedback',
  scope: 'feedback.write',
  input: z.object({
    org: orgInput,
    card_id: z.string().uuid(),
    title: z.string().min(1).max(500).optional(),
    description: z.string().max(20000).optional(),
    append_description: z.string().min(1).max(20000).optional(),
    priority: z.enum(PRIORITIES).optional(),
    post_meta_merge: z.record(z.string(), z.unknown()).optional()
  }).strict().refine(
    v => !(v.description && v.append_description),
    { message: 'Provide either description or append_description, not both.' }
  ),
  handler: async (input, ctx) => {
    try {
      const result = await withOrgPermission(ctx.event, { appId: 'feedback', org: input.org }, 'feedback.write', async (tx, tctx) => {
        await requireFeedbackItem(ctx.event, tx, tctx, input.card_id, 'update')
        const record = await getRecord(tx, tctx, FEEDBACK_RECORD_TYPE, input.card_id)
        const patch: RecordsFieldPatch = {}
        if (input.title) patch.name = input.title.trim()
        if (input.priority) patch.priority = input.priority
        if (input.description !== undefined) patch.description = input.description
        if (input.append_description) {
          const current = typeof record.fields.description === 'string' ? record.fields.description : ''
          patch.description = current ? `${current}\n\n${input.append_description}` : input.append_description
        }
        let metaChanged = false
        if (input.post_meta_merge) {
          const { fields, rest } = splitPostMeta(input.post_meta_merge)
          Object.assign(patch, fields)
          if (Object.keys(rest).length > 0) {
            await tx
              .updateTable('feedback_items')
              .set({ meta: sql`meta || ${JSON.stringify(rest)}::text::jsonb` })
              .where('record_id', '=', input.card_id)
              .execute()
            metaChanged = true
          }
        }
        if (Object.keys(patch).length === 0 && !metaChanged) {
          throw createError({ statusCode: 400, statusMessage: 'No changes provided.' })
        }
        if (Object.keys(patch).length > 0) {
          await applyFieldPatch(tx, tctx, FEEDBACK_RECORD_TYPE, input.card_id, patch, { sharing: 'ask' })
        }
        await mcpLog('UPDATE', 'feedback_items', input.card_id, ctx, {
          changed: [...Object.keys(patch), ...(metaChanged ? ['post_meta'] : [])]
        }, asAuditExecutor(tx))
        return { id: input.card_id }
      })
      return textResult(`Updated card ${result.id}`, result)
    } catch (err) {
      return mcpError(err)
    }
  }
})

export const messageSubmitterTool = defineMcpTool({
  name: 'feedback_message_submitter',
  title: 'Email the Person Who Sent a Card',
  description: 'Email the person who sent a card (feedback from a site\'s widget) and add the message to the card\'s conversation, with a link to their feedback page where they can answer. `body` is Markdown written for that person: plain words, no code or jargon. `mark_done` moves the card to DONE, for telling them what was done; `wait` moves it to PENDING, for asking them something. This emails a real person and can\'t be undone: only call it when a human asked you to send it; to have a person review it first, use feedback_save_draft. Fails when the person left no email address. For a note only the team sees, use records_add_comment instead.',
  appId: 'feedback',
  scope: 'feedback.write',
  input: z.object({
    org: orgInput,
    card_id: z.string().uuid(),
    body: z.string().trim().min(1).max(MESSAGE_CAP),
    mark_done: z.boolean().optional(),
    wait: z.boolean().optional()
  }).strict().refine(
    v => !(v.mark_done && v.wait),
    { message: 'Provide either mark_done or wait, not both.' }
  ),
  handler: async (input, ctx) => {
    try {
      const result = await withOrgPermission(ctx.event, { appId: 'feedback', org: input.org }, 'feedback.write', async (tx, tctx) => {
        await requireFeedbackItem(ctx.event, tx, tctx, input.card_id, 'update')
        const message = await sendFeedbackMessage(tx, tctx, {
          recordId: input.card_id,
          body: input.body,
          status: input.mark_done ? 'done' : input.wait ? 'pending' : null
        })
        const record = await getRecord(tx, tctx, FEEDBACK_RECORD_TYPE, input.card_id)
        await mcpLog('UPDATE', 'feedback_items', input.card_id, ctx, {
          message_to: message.sentTo,
          column: columnName(record.status)
        }, asAuditExecutor(tx))
        return { id: input.card_id, message_id: message.id, sent_to: message.sentTo, column: columnName(record.status) }
      })
      return textResult(`Emailed ${result.sent_to}; the card is in ${result.column}`, result)
    } catch (err) {
      return mcpError(err)
    }
  }
})

export const saveDraftTool = defineMcpTool({
  name: 'feedback_save_draft',
  title: 'Save a Reply Draft on a Card',
  description: 'Save a reply to the person who sent a card (feedback from a site\'s widget) as a draft, for someone on the team to review, change and send from the card\'s Reply tab. Sends nothing. `body` is Markdown written for that person: plain words, no code or jargon. To show a picture, upload it to the same card first with records_begin_image_upload (type "feedback") and records_complete_image_upload, and put the markdown that returns in the body. `mark_done` or `wait` say what sending it will do to the card (DONE or PENDING). A card holds one draft: saving again replaces your earlier draft, and a draft a teammate saved is never replaced. Fails when the person left no email address.',
  appId: 'feedback',
  scope: 'feedback.write',
  destructive: false,
  input: z.object({
    org: orgInput,
    card_id: z.string().uuid(),
    body: z.string().trim().min(1).max(MESSAGE_CAP),
    mark_done: z.boolean().optional(),
    wait: z.boolean().optional()
  }).strict().refine(
    v => !(v.mark_done && v.wait),
    { message: 'Provide either mark_done or wait, not both.' }
  ),
  handler: async (input, ctx) => {
    try {
      const result = await withOrgPermission(ctx.event, { appId: 'feedback', org: input.org }, 'feedback.write', async (tx, tctx) => {
        await requireFeedbackItem(ctx.event, tx, tctx, input.card_id, 'update')
        const clientId = tctx.clientId ?? ctx.auth.clientId
        const { rows } = await sql<{ client_name: string | null }>`
          select client_name from oauth_clients where client_id = ${clientId}
        `.execute(tx)
        const clientName = rows[0]?.client_name?.trim() || clientId || 'AI'
        await saveFeedbackDraft(tx, tctx, {
          recordId: input.card_id,
          body: input.body,
          then: input.mark_done ? 'done' : input.wait ? 'pending' : null,
          clientName
        })
        await mcpLog('UPDATE', 'feedback_items', input.card_id, ctx, { draft_saved: true }, asAuditExecutor(tx))
        return { id: input.card_id }
      })
      return textResult(`Saved a reply draft on card ${result.id}. Nothing was sent; it waits in the card's Reply tab for a person to review and send.`, result)
    } catch (err) {
      return mcpError(err)
    }
  }
})

export const feedbackMcpTools = [
  listProjectsTool,
  listCardsTool,
  getCardTool,
  createProjectTool,
  createCardTool,
  moveCardTool,
  updateCardTool,
  messageSubmitterTool,
  saveDraftTool
]
