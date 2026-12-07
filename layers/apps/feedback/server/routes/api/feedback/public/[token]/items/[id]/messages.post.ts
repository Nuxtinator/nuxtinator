/**
 * POST /api/feedback/public/:token/items/:id/messages — the person answers on
 * their page. Body: { body }. Only for their own items on that page.
 */
import { getRouterParam, readBody, setResponseHeader } from 'h3'
import { z } from 'zod'
import { enforceWidgetRateLimit, widgetClientIp } from '../../../../../../../utils/rate-limit'
import { isListedItemOf, loadPublicFeedbackPage, withSubmitterLink } from '../../../../../../../utils/feedback-public'
import { MESSAGE_CAP, receiveFeedbackMessage } from '../../../../../../../utils/feedback-messages'

const Body = z.object({ body: z.string().trim().min(1, 'Write a message first').max(MESSAGE_CAP) })
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export default defineEventHandler(async (event) => {
  const token = getRouterParam(event, 'token') ?? ''
  const id = getRouterParam(event, 'id') ?? ''
  await enforceWidgetRateLimit(event, 'ratelimit.feedback.page.reply', 'ip', widgetClientIp(event), 10, 60_000)
  setResponseHeader(event, 'Cache-Control', 'no-store')
  const parsed = Body.safeParse(await readBody(event))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: parsed.error.issues[0]?.message ?? 'Invalid body' })
  if (!UUID_RE.test(id)) throw createError({ statusCode: 404, statusMessage: 'Feedback not found' })

  return await withSubmitterLink(event, token, async (tx, submitter, orgId) => {
    if (!(await isListedItemOf(tx, submitter.id, id))) {
      throw createError({ statusCode: 404, statusMessage: 'This feedback is closed or no longer here.' })
    }
    await receiveFeedbackMessage(tx, orgId, { recordId: id, body: parsed.data.body, via: 'link' })
    return await loadPublicFeedbackPage(tx, submitter)
  })
})
