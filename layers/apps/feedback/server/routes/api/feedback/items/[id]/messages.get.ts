/** GET /api/feedback/items/:id/messages — the conversation with the person who sent it, newest first. */
import { getRouterParam } from 'h3'
import { withOrgPermission } from '#tenant/server'
import { listFeedbackMessages } from '../../../../../utils/feedback-messages'
import { requireFeedbackItem } from '../../../../../utils/feedback-item-access'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  return await withOrgPermission(event, { appId: 'feedback' }, 'feedback.read', async (tx, ctx) => {
    await requireFeedbackItem(event, tx, ctx, id)
    return { messages: await listFeedbackMessages(tx, id) }
  })
})
