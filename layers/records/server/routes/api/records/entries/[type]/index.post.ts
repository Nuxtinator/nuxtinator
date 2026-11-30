// POST /api/records/entries/:type
// Body: { fields: { <fieldKey>: value }, confirmShare? } — `name` arrives as fields.name
// like any other field; multi-value fields take an array or the D.T-style
// { values: [...] } list. Runs the kernel's field-patch pipeline (validation,
// storage routing, activity) and returns the hydrated record detail with the
// caller's capability flags. Permission: the type evaluator's create answer.

import { z } from 'zod'
import { withOrgContext } from '#tenant/server'
import { applyFieldPatch, listRecordTextImages, requireRecordType, requireTypePermission, resolveTypeCapabilities } from '#records/server'

const Body = z.object({
  fields: z.record(z.string(), z.unknown()),
  // Resends a write refused because it would share the record with someone
  // named in an access-granting people field (409 records.share_confirmation).
  confirmShare: z.boolean().optional()
})

export default defineEventHandler(async (event) => {
  const typeKey = getRouterParam(event, 'type')!
  return await withOrgContext(event, async (tx, ctx) => {
    await requireTypePermission(tx, ctx, typeKey, 'create')
    await requireRecordType(tx, typeKey, ctx)

    const parsed = Body.safeParse(await readBody(event))
    if (!parsed.success) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid body', data: parsed.error.flatten() })
    }

    const record = await applyFieldPatch(tx, ctx, typeKey, null, parsed.data.fields, {
      sharing: parsed.data.confirmShare ? 'confirmed' : 'ask'
    })
    const caps = await resolveTypeCapabilities(tx, ctx, typeKey)
    return {
      id: record.id,
      typeKey: record.recordType,
      name: record.name,
      status: record.status,
      fields: record.fields,
      createdAt: record.createdAt,
      updatedAt: record.updatedAt,
      createdBy: record.createdBy,
      userId: record.userId,
      images: await listRecordTextImages(tx, record.id),
      // A fresh record has no shares, so canEdit is the plain type answer.
      capabilities: { canEdit: caps.update, canShare: caps.share, canDelete: caps.delete }
    }
  })
})
