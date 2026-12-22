// GET /api/records/schema/types/:type/fields
// Merged field definitions for one record type — everything the client needs
// to render list columns and detail sections. Returns
// { sections: Record<key, { label, order? }>, statusField, closedReasonField
// (null unless the type can be closed with a reason), dueField (null unless
// the type has a due date), peopleType (the people records' type, e.g.
// contacts, while it is available and this type's people fields can name
// them; null otherwise), fields: [{ key, kind,
//   label, icon, section, required, searchable, hidden, order, options, custom, orphan,
//   channelType, single, target, hierarchy, pair, reverseKey, source, multiple,
//   grantsAccess, peopleRecords, peopleType (the type it names people records of, while
//   available), peopleRecordsLocked (a people field that can't be set to name them),
//   selfService (people who can see a record add or remove themselves),
//   column, due, filterOps? }] } sorted by order.
// `filterOps` lists the filter operators the field's storage driver or
// registered kind adds; `settings` holds a registered kind's settings. `column` and
// `statusField` carry the promoted-column flags so clients never infer them
// from key conventions. Hidden and stale (orphan) fields only appear for
// schema managers. Permission: org membership.

import { withOrgContext } from '#tenant/server'
import { isRecordsLayerFieldKind } from '#records'
import { closingRulesOf, getRecordTypeFields, getRecordsPeopleType, holdRecordsSettings, recordsExtraFilterOps, recordsFieldTakesPeopleRecords, recordsPeopleTypeKey, requireRecordType, type RecordsFieldSetting } from '#records/server'

function filterOpsOf(f: RecordsFieldSetting) {
  const ops = recordsExtraFilterOps(f)
  return ops.length > 0 ? { filterOps: ops } : {}
}

export default defineEventHandler(async (event) => {
  const typeKey = getRouterParam(event, 'type')!
  return await withOrgContext(event, async (tx, ctx) => {
    holdRecordsSettings(tx)
    const type = await requireRecordType(tx, typeKey, ctx)
    const canManage = ctx.perms.has('records.schema.manage')
    const all = await getRecordTypeFields(tx, typeKey)
    const peopleType = await recordsPeopleTypeKey(tx)
    const fields = all
      .filter(f => canManage || (!f.hidden && !f.orphan))
      .map(f => ({
        key: f.key,
        kind: f.kind,
        label: f.label,
        icon: f.icon ?? null,
        section: f.section ?? null,
        required: f.required,
        searchable: f.searchable ?? false,
        hidden: f.hidden,
        order: f.order,
        options: f.options ?? null,
        custom: f.custom,
        orphan: f.orphan,
        channelType: f.channelType ?? null,
        single: f.single ?? false,
        target: f.target ?? null,
        hierarchy: f.hierarchy ?? null,
        pair: f.pair ?? null,
        reverseKey: f.reverseKey ?? null,
        source: f.source ?? null,
        multiple: f.multiple ?? false,
        grantsAccess: f.grantsAccess ?? false,
        peopleRecords: f.peopleRecords ?? false,
        peopleType: f.peopleRecords ? peopleType : null,
        peopleRecordsLocked: f.kind === 'user_select' && !recordsFieldTakesPeopleRecords(typeKey, f.key),
        selfService: f.selfService ?? false,
        column: f.column ?? null,
        default: f.default ?? null,
        due: f.due ?? false,
        readOnly: f.readOnly ?? false,
        emptyAsButton: f.emptyAsButton ?? false,
        settings: isRecordsLayerFieldKind(f.kind) ? f.settings ?? null : null,
        ...filterOpsOf(f)
      }))
    return {
      sections: type.sections,
      statusField: type.statusField ?? null,
      closedReasonField: closingRulesOf(type, all).reasonKey,
      dueField: all.find(f => f.due)?.key ?? null,
      peopleType: typeKey === getRecordsPeopleType() ? null : peopleType,
      fields
    }
  })
})
