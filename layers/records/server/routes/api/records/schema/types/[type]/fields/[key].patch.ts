// PATCH /api/records/schema/types/:type/fields/:key
// Updates a field's presentation: label (null reverts a manifest field to
// its code label), hidden, required, searchable, order, section, options and
// optionOrder (option keys in display order; null reverts), and a people
// field's peopleRecords (whether it can name contacts; null reverts) and
// selfService (whether people add or remove themselves; null reverts). Option
// values carry the option's full desired state (null removes the override /
// custom option). For manifest fields only actual overrides are persisted —
// per-option overrides and admin-added options land in config.options; for
// custom fields the row's own config is updated. `reverse` makes a one-way
// custom connection two-way, adding the field that shows its links on the
// target type; its links stay. Kind is immutable. Returns
// { field } in the fields-GET entry shape. Permission: records.schema.manage.

import { z } from 'zod'
import { withOrgPermission } from '#tenant/server'
import { RECORDS_SCHEMA_SLUG_RE, updateField } from '#records/server'

const Option = z.object({
  label: z.string().trim().min(1).max(60),
  color: z.enum(['primary', 'secondary', 'success', 'info', 'warning', 'error', 'neutral']).optional(),
  description: z.string().trim().max(200).optional(),
  deleted: z.boolean().optional(),
  // Status options only.
  closed: z.boolean().optional(),
  // Code-owned: accepted so merged options round-trip, then dropped.
  revokesConsent: z.boolean().optional()
}).strict()

const Body = z.object({
  label: z.string().trim().min(1).max(80).nullish(),
  // null reverts a manifest field to its code icon / clears a custom field's.
  icon: z.string().trim().min(1).max(80).nullish(),
  hidden: z.boolean().optional(),
  required: z.boolean().nullish(),
  // null reverts to the code default.
  searchable: z.boolean().nullish(),
  order: z.number().int().min(-100000).max(100000).nullish(),
  section: z.string().trim().min(1).max(60).nullish(),
  options: z.record(z.string(), Option.nullable()).optional(),
  optionOrder: z.array(z.string().max(41)).max(500).nullish(),
  peopleRecords: z.boolean().nullish(),
  selfService: z.boolean().nullish(),
  reverse: z.object({
    label: z.string().trim().min(1).max(80),
    key: z.string().regex(RECORDS_SCHEMA_SLUG_RE, 'Must be a slug: [a-z][a-z0-9_]{1,40}').optional()
  }).strict().optional()
})

export default defineEventHandler(async (event) => {
  const typeKey = getRouterParam(event, 'type')!
  const fieldKey = getRouterParam(event, 'key')!
  return await withOrgPermission(event, { appId: 'records' }, 'records.schema.manage', async (tx, ctx) => {
    const parsed = Body.safeParse(await readBody(event))
    if (!parsed.success) {
      throw createError({ statusCode: 400, statusMessage: 'Invalid body', data: parsed.error.flatten() })
    }

    const field = await updateField(tx, ctx, typeKey, fieldKey, parsed.data)
    return {
      field: {
        key: field.key,
        kind: field.kind,
        label: field.label,
        icon: field.icon ?? null,
        section: field.section ?? null,
        required: field.required,
        searchable: field.searchable ?? false,
        hidden: field.hidden,
        order: field.order,
        options: field.options ?? null,
        custom: field.custom,
        orphan: field.orphan,
        channelType: field.channelType ?? null,
        single: field.single ?? false,
        target: field.target ?? null,
        hierarchy: field.hierarchy ?? null,
        pair: field.pair ?? null,
        reverseKey: field.reverseKey ?? null,
        source: field.source ?? null,
        multiple: field.multiple ?? false,
        peopleRecords: field.peopleRecords ?? false,
        selfService: field.selfService ?? false,
        column: field.column ?? null
      }
    }
  })
})
