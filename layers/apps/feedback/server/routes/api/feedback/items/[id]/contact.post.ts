/**
 * POST /api/feedback/items/:id/contact — puts the person who sent the item in
 * the CRM. Body `{ name }` makes a contact with their email address;
 * `{ contactId }` adds the address to that contact. The address is the link,
 * so everything they sent from it, before and after, matches the contact.
 * Returns the contact. 404 when the caller can't use contacts; 409 when a
 * contact already holds the address.
 */
import { getRouterParam, readBody } from 'h3'
import { z } from 'zod'
import { withOrgPermission } from '#tenant/server'
import { applyFieldPatch, assertRecordVisible, requireRecordUpdate, requireTypePermission } from '#records/server'
import { requireFeedbackItem } from '../../../../../utils/feedback-item-access'
import { CONTACTS_RECORD_TYPE, contactEmailFieldKey, contactIdsByEmail, contactsOpenTo } from '../../../../../utils/feedback-contacts'

const Body = z.union([
  z.object({ name: z.string().trim().min(1, 'Give the contact a name').max(300) }).strict(),
  z.object({ contactId: z.string().uuid() }).strict()
])

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id')!
  const parsed = Body.safeParse(await readBody(event))
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: parsed.error.issues[0]?.message ?? 'Invalid body' })
  const body = parsed.data

  return await withOrgPermission(event, { appId: 'feedback' }, 'feedback.write', async (tx, ctx) => {
    if (!(await contactsOpenTo(tx, ctx))) throw createError({ statusCode: 404, statusMessage: 'Contacts aren\'t available here.' })
    await requireFeedbackItem(event, tx, ctx, id)
    const row = await tx
      .selectFrom('feedback_items as fi')
      .innerJoin('feedback_submitters as s', 's.id', 'fi.submitter_id')
      .select('s.email')
      .where('fi.record_id', '=', id)
      .executeTakeFirst()
    const email = row?.email
    if (!email) throw createError({ statusCode: 400, statusMessage: 'They left no email address.' })
    if ((await contactIdsByEmail(tx, [email])).size > 0) {
      throw createError({ statusCode: 409, statusMessage: 'A contact already has this email address.' })
    }
    const field = await contactEmailFieldKey(tx)
    if (!field) throw createError({ statusCode: 404, statusMessage: 'Contacts have no email field.' })

    if ('name' in body) {
      await requireTypePermission(tx, ctx, CONTACTS_RECORD_TYPE, 'create')
      const record = await applyFieldPatch(tx, ctx, CONTACTS_RECORD_TYPE, null, {
        name: body.name,
        [field]: { values: [{ value: email, primary: true }] }
      })
      return { id: record.id, name: record.name }
    }

    await requireTypePermission(tx, ctx, CONTACTS_RECORD_TYPE, 'read')
    await assertRecordVisible(tx, ctx, CONTACTS_RECORD_TYPE, body.contactId)
    await requireRecordUpdate(tx, ctx, CONTACTS_RECORD_TYPE, body.contactId)
    const record = await applyFieldPatch(tx, ctx, CONTACTS_RECORD_TYPE, body.contactId, {
      [field]: { values: [{ value: email }] }
    })
    return { id: record.id, name: record.name }
  })
})
