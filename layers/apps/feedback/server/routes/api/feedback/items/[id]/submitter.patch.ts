/**
 * PATCH /api/feedback/items/:id/submitter — correct who sent the item.
 * Body: { name, email }; an empty email removes the address from this item.
 * Returns what happened: `updated` (the person changed), `linked` (the item
 * moved to the person who already uses that address) or `detached`.
 */
import { getRouterParam, readBody } from 'h3'
import { z } from 'zod'
import { withOrgPermission } from '#tenant/server'
import { logUpdate } from '#core/server/utils/activity-logger'
import { isPlainEmailAddress } from '#core/server/utils/email-address'
import { requireFeedbackItem } from '../../../../../utils/feedback-item-access'
import { changeItemSubmitter } from '../../../../../utils/feedback-submitter-edit'

const Body = z.object({
  name: z.string().trim().max(100, 'Keep the name under 100 characters').default(''),
  email: z.string().trim().max(254).default('')
})

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const parsed = Body.safeParse(await readBody(event))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: parsed.error.issues[0]?.message ?? 'Invalid body' })
  const { name, email } = parsed.data
  if (!name && !email) throw createError({ statusCode: 400, statusMessage: 'Give a name or an email address.' })
  if (email && !isPlainEmailAddress(email)) throw createError({ statusCode: 400, statusMessage: 'That isn\'t an email address.' })

  return await withOrgPermission(event, { appId: 'feedback' }, 'feedback.write', async (tx, ctx) => {
    await requireFeedbackItem(event, tx, ctx, id, 'update')
    const res = await changeItemSubmitter(tx, ctx, id, { name, email: email || null })
    logUpdate('feedback_items', id, ctx.userId, { submitter: res.outcome, submitter_id: res.submitterId })
    return res
  })
})
