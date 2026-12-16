// GET /api/records/people/:id/assigned
// The records the caller can see that name the people record :id (a contact)
// in a people field: { items: [{ id, typeKey, typeLabel, name, status:
// { key, label, color } | null, closed, due }] }, open ones first.
// Empty while the people type is unavailable. Permission: org membership,
// then the people record's and each record's own visibility (404 when the
// caller can't see the people record).

import { z } from 'zod'
import { withOrgContext } from '#tenant/server'
import { listRecordsPersonAssignments } from '../../../../../utils/people-refs'

const uuid = z.string().uuid()

export default defineEventHandler(async (event) => {
  const id = getRouterParam(event, 'id') ?? ''
  if (!uuid.safeParse(id).success) {
    throw createError({ statusCode: 404, statusMessage: 'Record not found.' })
  }
  return await withOrgContext(event, async (tx, ctx) => {
    return { items: await listRecordsPersonAssignments(tx, ctx, id) }
  })
})
