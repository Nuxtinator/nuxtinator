/**
 * GET /api/feedback/public/:token — a person's own feedback page: their open
 * feedback and its conversation. Public; the link is the key.
 */
import { getRouterParam, setResponseHeader } from 'h3'
import { enforceWidgetRateLimit, widgetClientIp } from '../../../../utils/rate-limit'
import { loadPublicFeedbackPage, withSubmitterLink } from '../../../../utils/feedback-public'

export default defineEventHandler(async (event) => {
  await enforceWidgetRateLimit(event, 'ratelimit.feedback.page', 'ip', widgetClientIp(event), 60, 60_000)
  setResponseHeader(event, 'Cache-Control', 'no-store')
  setResponseHeader(event, 'Referrer-Policy', 'no-referrer')
  const token = getRouterParam(event, 'token') ?? ''
  return await withSubmitterLink(event, token, (tx, submitter) => loadPublicFeedbackPage(tx, submitter))
})
