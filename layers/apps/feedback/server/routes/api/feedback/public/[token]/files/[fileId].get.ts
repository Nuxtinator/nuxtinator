/**
 * GET /api/feedback/public/:token/files/:fileId — a picture in a message the
 * team sent the person, through their link: redirects to a fresh signed
 * link, so the images in an email keep working. Public; the link is the key,
 * and only files of messages on that person's own items open.
 */
import { getRouterParam, sendRedirect, setResponseHeader } from 'h3'
import { listRecordAttachments } from '#records/server'
import { enforceWidgetRateLimit, widgetClientIp } from '../../../../../../utils/rate-limit'
import { withSubmitterLink } from '../../../../../../utils/feedback-public'
import { MESSAGE_FILES_PREFIX } from '../../../../../../utils/feedback-items'

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export default defineEventHandler(async (event) => {
  await enforceWidgetRateLimit(event, 'ratelimit.feedback.page.file', 'ip', widgetClientIp(event), 300, 60_000)
  setResponseHeader(event, 'Cache-Control', 'no-store')
  setResponseHeader(event, 'Referrer-Policy', 'no-referrer')
  const token = getRouterParam(event, 'token') ?? ''
  const fileId = getRouterParam(event, 'fileId') ?? ''
  const notFound = () => createError({ statusCode: 404, statusMessage: 'File not found' })
  if (!UUID_RE.test(fileId)) throw notFound()

  const url = await withSubmitterLink(event, token, async (tx, submitter) => {
    const escaped = MESSAGE_FILES_PREFIX.replace(/[\\%_]/g, m => `\\${m}`)
    const file = await tx
      .selectFrom('records_attachments as a')
      .innerJoin('feedback_items as fi', 'fi.record_id', 'a.record_id')
      .select(['a.record_id', 'a.field_key'])
      .where('a.id', '=', fileId)
      .where('fi.submitter_id', '=', submitter.id)
      .where('a.field_key', 'like', `${escaped}%`)
      .executeTakeFirst()
    if (!file) throw notFound()
    const files = await listRecordAttachments(tx, [file.record_id], [file.field_key])
    return files.get(file.record_id)?.get(file.field_key)?.find(f => f.id === fileId)?.url ?? null
  })
  if (!url) throw notFound()
  return sendRedirect(event, url, 302)
})
