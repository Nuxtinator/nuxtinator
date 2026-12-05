// Record display timeline writer. records_activity is the record-keyed
// timeline shown on the detail page — it cascades away with the record.
// Compliance-grade consent history lives in crm_consent_events (channel-keyed,
// survives record deletion) and is written by the consent service, not here.
// Core's activity_logs are untouched by the records kernel.

import { sql } from 'kysely'
import type { Transaction } from 'kysely'
import type { Database } from '#core/server/database/schema'
import type { TenantContext } from '#tenant/server'

// Well-known actions plus freeform system actions (carried with a `note`).
export type RecordsActivityAction
  = | 'created'
    | 'field_changed'
    | 'channel_linked'
    | 'channel_unlinked'
    | 'consent_changed'
    | 'shared'
    | 'unshared'
    | 'deleted'
    | (string & {})

export interface RecordsActivityOpts {
  fieldKey?: string
  old?: unknown
  new?: unknown
  /** Human-readable message for events not tied to a field. */
  note?: string
  /** Display name for system/magic-link actors; wins over user-name resolution. */
  actorLabel?: string
  /** The acting user in place of `ctx.userId`; null for a system actor. */
  actorUserId?: string | null
}

/** Repeated changes to one field by one person within this window share a row. */
export const RECORDS_ACTIVITY_MERGE_WINDOW = '5 minutes'

export async function recordRecordsActivity(
  tx: Transaction<Database>,
  ctx: TenantContext,
  recordId: string,
  action: RecordsActivityAction,
  opts: RecordsActivityOpts = {}
): Promise<void> {
  const actorUserId = opts.actorUserId === undefined ? ctx.userId : opts.actorUserId
  if (action === 'field_changed' && opts.fieldKey && actorUserId
    && await mergeFieldChange(tx, ctx, recordId, actorUserId, opts)) return
  await tx
    .insertInto('records_activity')
    .values({
      record_id: recordId,
      actor_user_id: actorUserId,
      actor_label: opts.actorLabel ?? null,
      action,
      field_key: opts.fieldKey ?? null,
      // ::text::jsonb — the ::text stop forces the driver to bind the
      // pre-stringified value as plain text (postgres-js would otherwise
      // JSON-encode the string a second time, storing a jsonb string scalar);
      // Postgres then parses the text into the real jsonb value.
      old_value: sql`${JSON.stringify(opts.old ?? null)}::text::jsonb`,
      new_value: sql`${JSON.stringify(opts.new ?? null)}::text::jsonb`,
      note: opts.note ?? null,
      client_id: ctx.clientId ?? null
    })
    .execute()
}

// Folds a change into the same person's last change to that field when it is
// recent and nobody wrote to the record's timeline since: the row keeps its
// first old value, takes the new one and moves to now, or goes away when the
// field is back where it started. Returns false when a new row is needed.
async function mergeFieldChange(
  tx: Transaction<Database>,
  ctx: TenantContext,
  recordId: string,
  actorUserId: string,
  opts: RecordsActivityOpts
): Promise<boolean> {
  const last = await tx
    .selectFrom('records_activity')
    .select(['id', 'old_value', 'created_at'])
    .where('record_id', '=', recordId)
    .where('action', '=', 'field_changed')
    .where('field_key', '=', opts.fieldKey!)
    .where('actor_user_id', '=', actorUserId)
    .where('client_id', 'is not distinct from', ctx.clientId ?? null)
    .where('actor_label', 'is not distinct from', opts.actorLabel ?? null)
    .where(sql<boolean>`created_at > now() - ${RECORDS_ACTIVITY_MERGE_WINDOW}::interval`)
    .orderBy('created_at', 'desc')
    .orderBy('id', 'desc')
    .limit(1)
    .executeTakeFirst()
  if (!last) return false

  const since = sql<boolean>`created_at > ${last.created_at}`
  const interrupted = await tx
    .selectFrom('records_activity')
    .select('id')
    .where('record_id', '=', recordId)
    .where(since)
    .where(eb => eb.or([
      eb('action', '!=', 'field_changed'),
      eb('actor_user_id', 'is distinct from', actorUserId)
    ]))
    .unionAll(tx.selectFrom('records_comments').select('id').where('record_id', '=', recordId).where(since))
    .limit(1)
    .executeTakeFirst()
  if (interrupted) return false

  if (JSON.stringify(last.old_value ?? null) === JSON.stringify(opts.new ?? null)) {
    await tx.deleteFrom('records_activity').where('id', '=', last.id).execute()
  } else {
    await tx
      .updateTable('records_activity')
      .set({
        new_value: sql`${JSON.stringify(opts.new ?? null)}::text::jsonb`,
        created_at: sql`now()`
      })
      .where('id', '=', last.id)
      .execute()
  }
  return true
}
