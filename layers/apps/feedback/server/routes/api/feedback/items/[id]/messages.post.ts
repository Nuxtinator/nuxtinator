/**
 * POST /api/feedback/items/:id/messages — write to the person who sent the
 * item. Body: { body, wait? }. Saves the message and emails it (once the
 * transaction commits); `wait` puts the item in Pending until they answer.
 */
import { getRouterParam, readBody } from 'h3'
import { z } from 'zod'
import { withOrgPermission } from '#tenant/server'
import { logUpdate } from '#core/server/utils/activity-logger'
import { MESSAGE_CAP, sendFeedbackMessage } from '../../../../../utils/feedback-messages'
import { requireFeedbackItem } from '../../../../../utils/feedback-item-access'

const Body = z.object({
  body: z.string().trim().min(1, 'Write a message first').max(MESSAGE_CAP),
  wait: z.boolean().default(false)
})

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const parsed = Body.safeParse(await readBody(event))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: parsed.error.issues[0]?.message ?? 'Invalid body' })

  return await withOrgPermission(event, { appId: 'feedback' }, 'feedback.write', async (tx, ctx) => {
    await requireFeedbackItem(event, tx, ctx, id, 'update')
    const message = await sendFeedbackMessage(tx, ctx, { recordId: id, body: parsed.data.body, wait: parsed.data.wait })
    logUpdate('feedback_items', id, ctx.userId, { message_to: message.sentTo, wait: parsed.data.wait })
    return { message }
  })
})
