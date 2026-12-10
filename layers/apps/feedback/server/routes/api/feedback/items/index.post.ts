/**
 * POST /api/feedback/items — a team member files an item on a project, as its sender.
 * Body: { projectId, title, type?, details?, description? }. `details` is what they
 * report, kept the way the widget keeps it: the problem for a bug, the idea for an idea.
 * Returns the new item's id.
 */
import { readBody } from 'h3'
import { z } from 'zod'
import { withOrgPermission } from '#tenant/server'
import { requireRecordType, requireTypePermission } from '#records/server'
import { FEEDBACK_RECORD_TYPE } from '../../../../../app/utils/manifests/feedback'
import { assertFeedbackProjectVisible } from '../../../../utils/feedback-access'
import { accountAsSubmitter, createFeedbackItem } from '../../../../utils/feedback-items'

const Body = z.object({
  projectId: z.string().uuid(),
  title: z.string().trim().min(1, 'Give it a title').max(500),
  type: z.enum(['bug', 'idea', 'feature', 'task', 'artifact']).default('task'),
  details: z.string().trim().max(20_000).optional(),
  description: z.string().max(100_000).optional()
})

export default defineEventHandler(async (event) => {
  const parsed = Body.safeParse(await readBody(event))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: parsed.error.issues[0]?.message ?? 'Invalid body' })
  const input = parsed.data

  return await withOrgPermission(event, { appId: 'feedback' }, 'feedback.read', async (tx, ctx) => {
    await requireRecordType(tx, FEEDBACK_RECORD_TYPE, ctx)
    await requireTypePermission(tx, ctx, FEEDBACK_RECORD_TYPE, 'create')
    await assertFeedbackProjectVisible(event, tx, ctx, input.projectId)
    const { recordId } = await createFeedbackItem(tx, ctx, {
      projectId: input.projectId,
      type: input.type,
      title: input.title,
      submission: input.details
        ? (input.type === 'idea' ? { suggested_fix: input.details } : { problem_description: input.details })
        : undefined,
      submitter: await accountAsSubmitter(tx, ctx.userId),
      source: 'team',
      fields: input.description ? { description: input.description } : {}
    }, { sharing: 'ask' })
    return { id: recordId }
  })
})
