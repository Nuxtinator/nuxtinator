// The views at the top of the landing page: the ones pinned for the whole org
// (by people holding views.pin, in the order they arranged), and the ones each
// person starred for themselves. Only a view open to Everyone can be pinned; a
// pinned or starred view the caller can no longer open isn't listed, and comes
// back with the access. The org's folders (folders.ts) come along.

import { z } from 'zod'
import { sql } from 'kysely'
import type { SqlBool, Transaction } from 'kysely'
import type { Database } from '#core/server/database/schema'
import type { TenantContext } from '#tenant/server'
import { requireView, viewOpenToUser } from './views'
import { listFolders, type ViewsFolder } from './folders'

type Tx = Transaction<Database>

/** How many views an org pins, and how many one person stars. */
export const VIEWS_PINS_MAX = 12
export const VIEWS_STARS_MAX = 100

export interface ViewsShelf {
  /** Pinned view ids, in their order. */
  pinned: string[]
  /** Starred view ids, oldest first. */
  starred: string[]
  /** The folders the caller sees, in their order. */
  folders: ViewsFolder[]
  canPin: boolean
}

export function canPinViews(ctx: TenantContext): boolean {
  return ctx.perms.has('views.pin')
}

export function requirePinPermission(ctx: TenantContext): void {
  if (!canPinViews(ctx)) throw createError({ statusCode: 403, statusMessage: 'Permission required: views.pin' })
}

// Whether the caller opens the view aliased `v`: theirs, shared with them, or open to them.
export function reachable(ctx: TenantContext) {
  return sql<SqlBool>`(v.owner_id = ${ctx.userId}::uuid
    or exists (select 1 from views_shares s where s.view_id = v.id and s.user_id = ${ctx.userId}::uuid)
    or ${viewOpenToUser('v', ctx.userId)})`
}

export async function getShelf(tx: Tx, ctx: TenantContext): Promise<ViewsShelf> {
  const pinned = await tx
    .selectFrom('views_pins as p')
    .innerJoin('views_definitions as v', 'v.id', 'p.view_id')
    .select('p.view_id')
    .where(reachable(ctx))
    .orderBy('p.position', 'asc')
    .orderBy('p.created_at', 'asc')
    .execute()
  const starred = await tx
    .selectFrom('views_stars as st')
    .innerJoin('views_definitions as v', 'v.id', 'st.view_id')
    .select('st.view_id')
    .where('st.user_id', '=', ctx.userId)
    .where(reachable(ctx))
    .orderBy('st.created_at', 'asc')
    .execute()
  return {
    pinned: pinned.map(r => r.view_id),
    starred: starred.map(r => r.view_id),
    folders: await listFolders(tx, ctx),
    canPin: canPinViews(ctx)
  }
}

const uuidSchema = z.string().uuid()

/** A route's stored view id; 400 for anything else, built-in views included. */
export function parseShelfViewId(raw: unknown): string {
  const id = uuidSchema.safeParse(raw)
  if (!id.success) throw createError({ statusCode: 400, statusMessage: 'Invalid view id' })
  return id.data
}

/** Pins a view open to Everyone for the org, at the end. Pinning a pinned view changes nothing. */
export async function pinView(tx: Tx, ctx: TenantContext, viewId: string): Promise<void> {
  requirePinPermission(ctx)
  const { view } = await requireView(tx, ctx, viewId, 'view')
  if (view.visibility !== 'org') {
    throw createError({ statusCode: 400, statusMessage: 'Only a view open to Everyone can be pinned for the org' })
  }
  const existing = await tx.selectFrom('views_pins').select('view_id').where('view_id', '=', viewId).executeTakeFirst()
  if (existing) return
  const { n, last } = await tx
    .selectFrom('views_pins')
    .select(eb => [eb.fn.countAll<string>().as('n'), eb.fn.max('position').as('last')])
    .executeTakeFirstOrThrow()
  if (Number(n) >= VIEWS_PINS_MAX) {
    throw createError({ statusCode: 400, statusMessage: `An org pins up to ${VIEWS_PINS_MAX} views` })
  }
  await tx.insertInto('views_pins')
    .values({ view_id: viewId, position: (last ?? -1) + 1, pinned_by: ctx.userId })
    .execute()
}

export async function unpinView(tx: Tx, ctx: TenantContext, viewId: string): Promise<void> {
  requirePinPermission(ctx)
  await tx.deleteFrom('views_pins').where('view_id', '=', viewId).execute()
}

/**
 * Puts the pinned views in the order given. Ids the caller can't see keep
 * their place relative to each other, after the ones given.
 */
export async function reorderPins(tx: Tx, ctx: TenantContext, viewIds: string[]): Promise<void> {
  requirePinPermission(ctx)
  const rows = await tx.selectFrom('views_pins').select(['view_id', 'position']).orderBy('position', 'asc').execute()
  const pinned = new Set(rows.map(r => r.view_id))
  const given = [...new Set(viewIds)].filter(id => pinned.has(id))
  const rest = rows.map(r => r.view_id).filter(id => !given.includes(id))
  const order = [...given, ...rest]
  for (const [position, viewId] of order.entries()) {
    await tx.updateTable('views_pins').set({ position }).where('view_id', '=', viewId).execute()
  }
}

export async function starView(tx: Tx, ctx: TenantContext, viewId: string): Promise<void> {
  await requireView(tx, ctx, viewId, 'view')
  const { n } = await tx
    .selectFrom('views_stars')
    .select(eb => eb.fn.countAll<string>().as('n'))
    .where('user_id', '=', ctx.userId)
    .executeTakeFirstOrThrow()
  if (Number(n) >= VIEWS_STARS_MAX) {
    throw createError({ statusCode: 400, statusMessage: `You can star up to ${VIEWS_STARS_MAX} views` })
  }
  await tx.insertInto('views_stars')
    .values({ user_id: ctx.userId, view_id: viewId })
    .onConflict(oc => oc.columns(['user_id', 'view_id']).doNothing())
    .execute()
}

export async function unstarView(tx: Tx, ctx: TenantContext, viewId: string): Promise<void> {
  await tx.deleteFrom('views_stars').where('user_id', '=', ctx.userId).where('view_id', '=', viewId).execute()
}
