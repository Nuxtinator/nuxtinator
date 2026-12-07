/** DELETE /api/feedback/items/:id/draft — discard the item's reply draft and its pictures. */
import { getRouterParam } from 'h3'
import { withOrgPermission } from '#tenant/server'
import { discardFeedbackDraft } from '../../../../../utils/feedback-drafts'
import { requireFeedbackItem } from '../../../../../utils/feedback-item-access'

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  return await withOrgPermission(event, { appId: 'feedback' }, 'feedback.write', async (tx, ctx) => {
    await requireFeedbackItem(event, tx, ctx, id, 'update')
    await discardFeedbackDraft(tx, id)
    return { ok: true }
  })
})
