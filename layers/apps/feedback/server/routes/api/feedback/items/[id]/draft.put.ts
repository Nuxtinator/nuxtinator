/**
 * PUT /api/feedback/items/:id/draft — save the item's reply draft without
 * sending it. Body: { body, wait?, done? }, `body` the records editor's
 * Markdown; `wait` / `done` are what sending it will do. Replaces the item's
 * draft; returns { draft }.
 */
import { getRouterParam, readBody } from 'h3'
import { z } from 'zod'
import { withOrgPermission } from '#tenant/server'
import { MESSAGE_CAP } from '../../../../../utils/feedback-messages'
import { getFeedbackDraft, saveFeedbackDraft } from '../../../../../utils/feedback-drafts'
import { requireFeedbackItem } from '../../../../../utils/feedback-item-access'

const Body = z.object({
  body: z.string().trim().min(1, 'Write something first').max(MESSAGE_CAP),
  wait: z.boolean().default(false),
  done: z.boolean().default(false)
}).refine(v => !(v.wait && v.done), { message: 'Wait for a reply or mark it done, not both.' })

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const parsed = Body.safeParse(await readBody(event))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: parsed.error.issues[0]?.message ?? 'Invalid body' })

  return await withOrgPermission(event, { appId: 'feedback' }, 'feedback.write', async (tx, ctx) => {
    await requireFeedbackItem(event, tx, ctx, id, 'update')
    const { body, wait, done } = parsed.data
    await saveFeedbackDraft(tx, ctx, { recordId: id, body, then: done ? 'done' : wait ? 'pending' : null })
    return { draft: await getFeedbackDraft(tx, id) }
  })
})
