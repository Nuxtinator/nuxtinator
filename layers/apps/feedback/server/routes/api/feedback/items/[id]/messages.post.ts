/**
 * POST /api/feedback/items/:id/messages — write to the person who sent the
 * item. Body: { body, wait?, done?, fromDraft? }, `body` the records editor's
 * Markdown. Saves the message and emails it (once the transaction commits);
 * `wait` puts the item in Pending until they answer, `done` marks it done,
 * `fromDraft` says it is the item's saved draft, which sending removes.
 */
import { getRouterParam, readBody } from 'h3'
import { z } from 'zod'
import { withOrgPermission } from '#tenant/server'
import { logUpdate } from '#core/server/utils/activity-logger'
import { MESSAGE_CAP, sendFeedbackMessage } from '../../../../../utils/feedback-messages'
import { requireFeedbackItem } from '../../../../../utils/feedback-item-access'

const Body = z.object({
  body: z.string().trim().min(1, 'Write a message first').max(MESSAGE_CAP),
  wait: z.boolean().default(false),
  done: z.boolean().default(false),
  fromDraft: z.boolean().default(false)
}).refine(v => !(v.wait && v.done), { message: 'Wait for a reply or mark it done, not both.' })

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const parsed = Body.safeParse(await readBody(event))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: parsed.error.issues[0]?.message ?? 'Invalid body' })

  return await withOrgPermission(event, { appId: 'feedback' }, 'feedback.write', async (tx, ctx) => {
    await requireFeedbackItem(event, tx, ctx, id, 'update')
    const { body, wait, done, fromDraft } = parsed.data
    const message = await sendFeedbackMessage(tx, ctx, { recordId: id, body, status: done ? 'done' : wait ? 'pending' : null, fromDraft })
    logUpdate('feedback_items', id, ctx.userId, { message_to: message.sentTo, wait, done })
    return { message }
  })
})
