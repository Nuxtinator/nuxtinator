/**
 * POST /api/v1/feedback — public web component submission endpoint.
 *
 * Auth is OPTIONAL. Anonymous users can submit feedback (to reduce friction);
 * an email address, if they give one, gets them their own feedback page.
 * Authenticated users' submissions are tied to their account too, so the
 * widget's "My Submissions" lists them.
 *
 * Org membership is NOT required — anyone with a valid project_id can submit.
 * The submission becomes a New item in the project's inbox.
 *
 * Accepts both application/json and multipart/form-data (with `payload` JSON
 * part + `screenshot` / `attachments` file parts). Files upload to S3 and
 * are kept with what the person sent (SUBMISSION_FILES_KEY).
 */
import { readBody, readMultipartFormData, getHeader } from 'h3'
import { getWidgetAuthUser } from '../../../../utils/widget-auth'
import { enforceWidgetRateLimit, widgetClientIp } from '../../../../utils/rate-limit'
import { consumeRateLimit } from '#core/server/utils/rate-limit'
import { sql, type Transaction } from 'kysely'
import type { Database } from '#core/server/database/schema'
import { withProjectOrgContext, getMemberPermissions } from '#tenant/server'
import { filterRecipients } from '#core/server/utils/team-access'
import { db } from '#core/server/utils/database'
import { logCreate } from '#core/server/utils/activity-logger'
import { afterCommit } from '#core/server/utils/after-commit'
import { enqueueMail } from '#core/server/utils/mail'
import { isPlainEmailAddress } from '#core/server/utils/email-address'
import { uploadToS3, generateSignedUrl, deleteFromS3 } from '#core/server/utils/storage'
import { notifyNewFeedbackItem } from '../../../../utils/notify-recipients'
import { feedbackSystemContext } from '../../../../utils/feedback-access'
import { createFeedbackItem, SUBMISSION_FILES_KEY, submitterLink } from '../../../../utils/feedback-items'
import { currentOrgId } from '../../../../utils/feedback-public'
import { buildFeedbackReceivedEmail } from '../../../../utils/reply-email'

const ALLOWED_SUB_TYPES = ['bug', 'idea'] as const
type SubType = typeof ALLOWED_SUB_TYPES[number]

const CHAR_CAP = 2000

const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'image/gif',
  'application/pdf',
  'text/plain',
  'application/zip'
])

const MAX_FILE_BYTES = 10 * 1024 * 1024
const MAX_TOTAL_BYTES = 25 * 1024 * 1024
const MAX_ATTACHMENTS = 4

function clampString(v: unknown, max = CHAR_CAP): string {
  if (typeof v !== 'string') return ''
  const s = v.trim()
  return s.length > max ? s.slice(0, max) : s
}

// An absolute http(s) URL, else ''. Staff open page_url as a link, so other
// schemes (javascript:, data:) are never stored.
function httpUrl(v: unknown): string {
  const s = clampString(v)
  try {
    const protocol = new URL(s).protocol
    return protocol === 'http:' || protocol === 'https:' ? s : ''
  } catch {
    return ''
  }
}

interface IncomingFile {
  kind: 'screenshot' | 'attachment'
  filename: string
  mime: string
  buffer: Buffer
}

function sanitizeFilename(name: string): string {
  const base = String(name || 'upload').split(/[\\/]/).pop() || 'upload'
  return base.slice(0, 200)
}

export default defineEventHandler(async (event) => {
  // Per-IP cap first — before parsing multipart / reading file bytes. Anonymous
  // submissions are the abuse path, so they get a tighter limit than signed-in.
  const signedIn = !!getWidgetAuthUser(event, null)
  await enforceWidgetRateLimit(event, 'ratelimit.feedback.submit', 'ip', widgetClientIp(event), signedIn ? 20 : 5, 60_000)

  const contentType = (getHeader(event, 'content-type') || '').toLowerCase()
  const isMultipart = contentType.startsWith('multipart/form-data')

  let body: any = {}
  const incomingFiles: IncomingFile[] = []

  if (isMultipart) {
    const parts = await readMultipartFormData(event) || []
    let totalBytes = 0
    let attachmentCount = 0
    let screenshotCount = 0

    for (const part of parts) {
      if (!part.name) continue
      if (part.name === 'payload' && !part.filename) {
        try {
          body = JSON.parse(part.data.toString('utf8'))
        } catch {
          throw createError({ statusCode: 400, statusMessage: 'invalid payload JSON' })
        }
        continue
      }
      if (!part.filename) continue
      const kind: IncomingFile['kind'] = part.name === 'screenshot' ? 'screenshot' : 'attachment'
      const mime = (part.type || 'application/octet-stream').toLowerCase()
      if (!ALLOWED_MIME_TYPES.has(mime)) {
        throw createError({ statusCode: 400, statusMessage: `unsupported file type: ${mime}` })
      }
      if (part.data.length > MAX_FILE_BYTES) {
        throw createError({ statusCode: 400, statusMessage: `file too large: ${part.filename}` })
      }
      totalBytes += part.data.length
      if (totalBytes > MAX_TOTAL_BYTES) {
        throw createError({ statusCode: 400, statusMessage: 'total upload size exceeds 25MB' })
      }
      if (kind === 'screenshot') {
        screenshotCount += 1
        if (screenshotCount > 1) {
          throw createError({ statusCode: 400, statusMessage: 'only one screenshot allowed' })
        }
      } else {
        attachmentCount += 1
        if (attachmentCount > MAX_ATTACHMENTS) {
          throw createError({ statusCode: 400, statusMessage: `too many attachments (max ${MAX_ATTACHMENTS})` })
        }
      }
      incomingFiles.push({
        kind,
        filename: sanitizeFilename(part.filename),
        mime,
        buffer: part.data
      })
    }
  } else {
    body = await readBody(event) ?? {}
  }

  const projectId = typeof body.project_id === 'string' ? body.project_id : ''
  if (!projectId) {
    throw createError({ statusCode: 400, statusMessage: 'project_id required' })
  }
  const authUser = getWidgetAuthUser(event, projectId)
  // Per-project cap before any S3 upload — bounds flooding of a single target
  // even across rotating IPs.
  await enforceWidgetRateLimit(event, 'ratelimit.feedback.submit.project', 'project', projectId, 60, 60_000)

  const problem_description = clampString(body.problem_description)
  const suggested_fix = clampString(body.suggested_fix)
  const submitter_name = clampString(body.submitter_name, 100)
  // Optional reply address from a visitor who isn't signed in; unverified. It
  // must be one the mail kernel sends to: the confirmation is queued with the item.
  const submitter_email = typeof body.submitter_email === 'string' ? body.submitter_email.trim() : ''
  if (!authUser && submitter_email && !isPlainEmailAddress(submitter_email)) {
    throw createError({ statusCode: 400, statusMessage: 'Invalid email address' })
  }

  const sub: SubType = (ALLOWED_SUB_TYPES as readonly string[]).includes(body.feedback_sub_type)
    ? body.feedback_sub_type as SubType
    : 'bug'

  // Each type requires its primary field: an idea needs the idea itself
  // (suggested_fix), a bug needs the problem statement (problem_description).
  // The complementary field is optional.
  if (sub === 'idea') {
    if (!suggested_fix) throw createError({ statusCode: 400, statusMessage: 'idea description required' })
  } else {
    if (!problem_description) throw createError({ statusCode: 400, statusMessage: 'problem_description required' })
  }
  if (!authUser && !submitter_name) throw createError({ statusCode: 400, statusMessage: 'submitter_name required' })

  // The notification headline: the idea itself, or the bug's problem.
  const notificationTitle = (sub === 'idea' ? suggested_fix : problem_description).slice(0, 140)

  // Upload to S3 BEFORE the transaction so a DB hiccup doesn't leave stray
  // attachment rows pointing at S3 blobs we'd then need to GC.
  const uploaded: { kind: IncomingFile['kind']; key: string; filename: string; mime: string; size: number }[] = []
  try {
    for (const f of incomingFiles) {
      const result = await uploadToS3(f.buffer, f.filename, f.mime, 'private', 'feedback')
      uploaded.push({
        kind: f.kind,
        key: result.key,
        filename: f.filename,
        mime: f.mime,
        size: f.buffer.length
      })
    }
  } catch (err) {
    for (const u of uploaded) {
      try { await deleteFromS3(u.key) } catch { /* swallow */ }
    }
    throw err
  }

  const submission = {
    problem_description,
    suggested_fix,
    page_url: httpUrl(body.page_url),
    page_path: typeof body.page_path === 'string' ? body.page_path.slice(0, CHAR_CAP) : '',
    locale: typeof body.locale === 'string' ? body.locale.slice(0, 40) : '',
    referrer: typeof body.referrer === 'string' ? body.referrer.slice(0, CHAR_CAP) : '',
    client_context: (body.client_context && typeof body.client_context === 'object' && !Array.isArray(body.client_context))
      ? body.client_context as Record<string, unknown>
      : {}
  }
  const submitterEmail = authUser ? (authUser.email ?? null) : (submitter_email || null)
  const submitterName = submitter_name || (authUser ? await accountName(authUser.userId) : '')

  try {
    const result = await withProjectOrgContext(event, projectId, async (tx) => {
      const project = await tx
        .selectFrom('projects')
        .select(['name', 'post_meta'])
        .where('id', '=', projectId)
        .executeTakeFirst()
      if (!project) throw createError({ statusCode: 404, statusMessage: 'Unknown project' })

      const orgId = await currentOrgId(tx)
      const { recordId, submitterId } = await createFeedbackItem(tx, feedbackSystemContext(orgId), {
        projectId,
        type: sub,
        submission,
        submitter: { email: submitterEmail, name: submitterName, userId: authUser?.userId ?? null },
        source: 'widget',
        meta: typeof body.screenshot_url === 'string' && body.screenshot_url ? { screenshot_url: body.screenshot_url.slice(0, CHAR_CAP) } : {}
      }, { system: { actorLabel: submitterName ? `${submitterName} (feedback form)` : 'Feedback form' } })

      const attachmentRows = uploaded.length > 0
        ? await tx
          .insertInto('records_attachments')
          .values(uploaded.map((u, i) => ({
            record_id: recordId,
            field_key: SUBMISSION_FILES_KEY,
            storage_key: u.key,
            filename: u.filename,
            mime: u.mime,
            size_bytes: u.size,
            sort_order: i,
            created_by: null
          })))
          .returning(['id', 'filename', 'mime', 'size_bytes', 'storage_key'])
          .execute()
        : []

      // The person's page link, by email: at most once a day per person, and
      // a few addresses an hour per visitor's IP. An address typed into the
      // form isn't checked, so then the mail carries neither their name nor
      // their words. Someone who can open this project on the board gets none.
      if (submitterId && submitterEmail && !(authUser && await seesProjectOnBoard(tx, authUser.userId, projectId))) {
        const recent = await tx
          .selectFrom('feedback_items')
          .select(sql<number>`count(*)::int`.as('n'))
          .where('submitter_id', '=', submitterId)
          .where('created_at', '>', sql<Date>`now() - interval '1 day'`)
          .executeTakeFirstOrThrow()
        const send = recent.n <= 1
          && (!!authUser || (await consumeRateLimit('feedback.confirmation', 'ip', widgetClientIp(event), 60 * 60_000, 3)).allowed)
        const linkUrl = send ? await submitterLink(tx, submitterId) : null
        if (linkUrl) {
          const appName = String(useRuntimeConfig().appName || '')
          const mail = await buildFeedbackReceivedEmail({
            orgId,
            name: authUser ? submitterName : '',
            appName,
            projectName: project.name,
            type: sub,
            submission: authUser ? submission : {},
            linkUrl
          })
          await enqueueMail(tx, { stream: 'system', orgId, to: submitterEmail, subject: mail.subject, html: mail.html, text: mail.text, ref: recordId })
        }
      }

      // Notify the project's configured digest recipients about the new item
      // once it has committed, so a failed notice never loses the feedback;
      // core's daily digest sweep turns these into one email per recipient.
      await afterCommit(tx, scope => scope(notifyTx => notifyNewFeedbackItem(notifyTx, {
        recordId,
        projectId,
        title: notificationTitle,
        projectName: project.name ?? null,
        subType: sub,
        actorId: authUser?.userId ?? null,
        projectPostMeta: project.post_meta
      })))

      return { recordId, attachmentRows }
    })

    logCreate('feedback_items', result.recordId, authUser?.userId, {
      source: 'feedback_widget',
      project_id: projectId,
      feedback_sub_type: sub,
      anonymous: !authUser,
      attachment_count: result.attachmentRows.length
    })

    const responseAttachments = await Promise.all(result.attachmentRows.map(async a => ({
      id: a.id,
      kind: a.mime.startsWith('image/') && uploaded.find(u => u.key === a.storage_key)?.kind === 'screenshot' ? 'screenshot' : 'attachment',
      filename: a.filename,
      mime_type: a.mime,
      size_bytes: Number(a.size_bytes),
      url: await generateSignedUrl(a.storage_key)
    })))

    return {
      id: result.recordId,
      status: 'new',
      created_at: new Date().toISOString(),
      project_id: projectId,
      problem_description,
      suggested_fix,
      feedback_sub_type: sub,
      attachments: responseAttachments
    }
  } catch (err) {
    // GC the S3 objects if the DB write failed after uploads succeeded.
    for (const u of uploaded) {
      try { await deleteFromS3(u.key) } catch { /* swallow */ }
    }
    throw err
  }
})

async function seesProjectOnBoard(tx: Transaction<Database>, userId: string, projectId: string): Promise<boolean> {
  if (!(await getMemberPermissions(tx, userId)).has('feedback.read')) return false
  return (await filterRecipients(tx, 'projects', projectId, [userId])).length > 0
}

async function accountName(userId: string): Promise<string> {
  const row = await db.selectFrom('users').select(['display_name']).where('id', '=', userId).executeTakeFirst()
  return row?.display_name ?? ''
}
