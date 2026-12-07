// The team correcting who sent an item: their name and email address.
//
// A person (feedback_submitters) is one email address in an org, so the
// address decides what changes:
// - the same address (or none before and after): the name changes, on every
//   item the person sent;
// - an address no one has used: the person's address changes too, on every
//   item, and they get a new private link, since the old one went to the old
//   address;
// - an address another person already sent feedback from: this item moves to
//   that person;
// - no address: this item keeps the name but no longer belongs to a person.
// A person left with no items is removed.

import { sql, type Transaction } from 'kysely'
import type { Database } from '#core/server/database/schema'
import type { TenantContext } from '#tenant/server'
import { recordRecordsActivity } from '#records/server'
import { ensureSubmitter, rotateSubmitterLink } from './feedback-items'

type Tx = Transaction<Database>

export type SubmitterChangeOutcome = 'updated' | 'linked' | 'detached'

export async function changeItemSubmitter(
  tx: Tx,
  ctx: TenantContext,
  recordId: string,
  input: { name: string, email: string | null }
): Promise<{ outcome: SubmitterChangeOutcome, submitterId: string | null }> {
  const name = input.name.trim().slice(0, 100)
  const email = input.email?.trim().toLowerCase() || null

  const item = await tx
    .selectFrom('feedback_items as fi')
    .leftJoin('feedback_submitters as s', 's.id', 'fi.submitter_id')
    .select(['fi.submitter_id', 'fi.submitter_name', 's.email', 's.name as s_name'])
    .where('fi.record_id', '=', recordId)
    .executeTakeFirst()
  if (!item) throw createError({ statusCode: 404, statusMessage: 'Feedback not found' })

  const currentId = item.submitter_id
  const currentEmail = item.email?.toLowerCase() ?? null
  const shownName = item.s_name || item.submitter_name

  const setItemName = () => tx
    .updateTable('feedback_items')
    .set({ submitter_name: name })
    .where('record_id', '=', recordId)
    .execute()

  if (!currentId && !email) {
    await setItemName()
    return { outcome: 'updated', submitterId: null }
  }

  if (currentId && email === currentEmail) {
    if (name !== item.s_name) await renameSubmitter(tx, currentId, name)
    await setItemName()
    return { outcome: 'updated', submitterId: currentId }
  }

  if (!email) {
    await moveItem(tx, ctx, recordId, currentId, null, name)
    await dropIfUnused(tx, currentId!)
    return { outcome: 'detached', submitterId: null }
  }

  const other = await tx
    .selectFrom('feedback_submitters')
    .select(['id', 'name'])
    .where(sql<boolean>`lower(email) = ${email}`)
    .executeTakeFirst()

  if (currentId && !other) {
    await tx
      .updateTable('feedback_submitters')
      .set({ email, name, updated_at: sql`now()` })
      .where('id', '=', currentId)
      .execute()
    await rotateSubmitterLink(tx, currentId)
    await setItemName()
    return { outcome: 'updated', submitterId: currentId }
  }

  let targetId: string
  if (other) {
    targetId = other.id
    // The other person keeps their name unless the team typed a new one.
    if (name && (!other.name || name !== shownName)) await renameSubmitter(tx, other.id, name)
  } else {
    targetId = (await ensureSubmitter(tx, { email, name }))!
  }
  await moveItem(tx, ctx, recordId, currentId, targetId, name)
  if (currentId) await dropIfUnused(tx, currentId)
  return { outcome: other ? 'linked' : 'updated', submitterId: targetId }
}

async function renameSubmitter(tx: Tx, id: string, name: string): Promise<void> {
  await tx.updateTable('feedback_submitters').set({ name, updated_at: sql`now()` }).where('id', '=', id).execute()
}

// Points the item, and its record's read-only From field, at another person
// (or none). Written directly: the records patch takes read-only fields only
// as a system write, which would log the change without the caller.
async function moveItem(tx: Tx, ctx: TenantContext, recordId: string, fromId: string | null, toId: string | null, name: string): Promise<void> {
  await tx
    .updateTable('feedback_items')
    .set({ submitter_id: toId, submitter_name: name })
    .where('record_id', '=', recordId)
    .execute()
  await tx
    .updateTable('records_entries')
    .set({
      data: toId ? sql`jsonb_set(data, '{submitter}', to_jsonb(${toId}::text))` : sql`data - 'submitter'`,
      updated_at: sql`now()`
    })
    .where('id', '=', recordId)
    .execute()
  await recordRecordsActivity(tx, ctx, recordId, 'field_changed', { fieldKey: 'submitter', old: fromId, new: toId })
}

async function dropIfUnused(tx: Tx, id: string): Promise<void> {
  await tx
    .deleteFrom('feedback_submitters')
    .where('id', '=', id)
    .where(({ not, exists, selectFrom }) => not(exists(
      selectFrom('feedback_items').select('record_id').where('submitter_id', '=', id)
    )))
    .execute()
}
