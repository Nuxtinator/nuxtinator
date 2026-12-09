/**
 * GET /api/feedback/items/:id/ai-context — the item as Markdown to paste into
 * an AI assistant (`feedbackItemForAi`), ending in what to do next given
 * its status. Returns { text }.
 */
import { getRouterParam } from 'h3'
import { withOrgPermission } from '#tenant/server'
import { requireFeedbackItem } from '../../../../../utils/feedback-item-access'
import { feedbackItemForAi } from '../../../../../utils/feedback-ai-context'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  return await withOrgPermission(event, { appId: 'feedback' }, 'feedback.read', async (tx, ctx) => {
    await requireFeedbackItem(event, tx, ctx, id)
    const { text } = await feedbackItemForAi(tx, ctx, id)
    return { text }
  })
})
