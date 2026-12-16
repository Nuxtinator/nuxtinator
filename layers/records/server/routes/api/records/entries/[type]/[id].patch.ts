// PATCH /api/records/entries/:type/:id
// Body: { fields: { <fieldKey>: value }, confirmShare? } — scalar fields take a value (null
// clears), multi-value fields take an array (replace) or the D.T-style
// { values: [{ value, delete? }], force_values? } list. Runs the kernel's
// field-patch pipeline and returns the updated hydrated detail with the
// caller's capability flags. Permission: the record-visibility rule plus the
// record-scoped update gate — the type evaluator's update answer OR an
// edit-level share on this record — or, for a patch that only adds or removes
// the caller on self-service people fields, the type's read answer.

import { z } from 'zod'
import { withOrgContext } from '#tenant/server'
import {
  applyFieldPatch,
  runRecordsPatchGuards,
  assertRecordVisible,
  listRecordTextImages,
  requireRecordPatch,
  requireRecordType,
  resolveTypeCapabilities
} from '#records/server'

const Body = z.object({
  fields: z.record(z.string(), z.unknown()),
  // Resends a write refused because it would share the record with someone
  // named in an access-granting people field (409 records.share_confirmation).
  confirmShare: z.boolean().optional()
})

export default defineEventHandler(async (event) => {
  const typeKey = getRouterParam(event, 'type')!
  const id = getRouterParam(event, 'id')!
  return await withOrgContext(event, async (tx, ctx) => {
    await requireRecordType(tx, typeKey, ctx)
    await assertRecordVisible(tx, ctx, typeKey, id)

    const parsed = Body.safeParse(await readBody(event))
    if (!parsed.success) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid body', data: parsed.error.flatten() })
    }
    const canEdit = await requireRecordPatch(tx, ctx, typeKey, id, parsed.data.fields)

    await runRecordsPatchGuards(tx, { typeKey, recordId: id, fields: parsed.data.fields })
    const record = await applyFieldPatch(tx, ctx, typeKey, id, parsed.data.fields, {
      sharing: parsed.data.confirmShare ? 'confirmed' : 'ask',
      selfOnly: !canEdit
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
      capabilities: { canEdit, canShare: caps.share, canDelete: caps.delete }
    }
  })
})
