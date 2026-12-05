/** POST /api/feedback/items/:id/read — the caller has seen the item's latest message. */
import { getRouterParam } from 'h3'
import { withOrgPermission } from '#tenant/server'
import { markFeedbackItemRead } from '../../../../../utils/feedback-messages'
import { requireFeedbackItem } from '../../../../../utils/feedback-item-access'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  return await withOrgPermission(event, { appId: 'feedback' }, 'feedback.read', async (tx, ctx) => {
    await requireFeedbackItem(event, tx, ctx, id)
    await markFeedbackItemRead(tx, id, ctx.userId)
    return { ok: true }
  })
})
