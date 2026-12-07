/** GET /api/feedback/items/:id/draft — the item's saved reply draft, or { draft: null }. */
import { getRouterParam } from 'h3'
import { withOrgPermission } from '#tenant/server'
import { getFeedbackDraft } from '../../../../../utils/feedback-drafts'
import { requireFeedbackItem } from '../../../../../utils/feedback-item-access'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  return await withOrgPermission(event, { appId: 'feedback' }, 'feedback.read', async (tx, ctx) => {
    await requireFeedbackItem(event, tx, ctx, id)
    return { draft: await getFeedbackDraft(tx, id) }
  })
})
