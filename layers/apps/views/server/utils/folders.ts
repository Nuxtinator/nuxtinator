// Folders on the landing page: named groups of views, the same for the whole
// org and arranged by people holding views.pin. A view sits in at most one;
// only a view open to Everyone or a team goes in one. A person sees a folder
// only when it holds a view they can open (people with views.pin see them
// all, to arrange them), and each person keeps their own choice of which
// folders are expanded; collapsed is the default.
//
// People with views.pin also arrange the lists: the folders and views of the
// Everyone and Teams lists share one order, and each folder orders its own
// views. What nobody placed follows the placed items, by name.

import { z } from 'zod'
import type { Transaction } from 'kysely'
import type { Database } from '#core/server/database/schema'
import type { TenantContext } from '#tenant/server'
import { isBuiltInViewId } from './builtin-views'
import { requireView } from './views'
import { canPinViews, reachable, requirePinPermission } from './shelf'

type Tx = Transaction<Database>

/** How many folders an org keeps. */
export const VIEWS_FOLDERS_MAX = 50

export const viewsFolderNameSchema = z.string().trim().min(1).max(80)

export interface ViewsFolder {
  id: string
  name: string
  /** Its place among the folders and views of the landing page's lists. */
  position: number
  /** The caller expanded it. */
  open: boolean
}

/** A folder or a view in a landing-page list. */
export interface ViewsListItem {
  kind: 'folder' | 'view'
  id: string
}

/** The folders the caller sees, in their order. */
export async function listFolders(tx: Tx, ctx: TenantContext): Promise<ViewsFolder[]> {
  let q = tx
    .selectFrom('views_folders as f')
    .leftJoin('views_folders_open as o', join => join
      .onRef('o.folder_id', '=', 'f.id')
      .on('o.user_id', '=', ctx.userId))
    .select(['f.id', 'f.name', 'f.position', 'o.user_id as opened_by'])
    .orderBy('f.position', 'asc')
    .orderBy('f.created_at', 'asc')
  if (!canPinViews(ctx)) {
    q = q.where(eb => eb.exists(eb
      .selectFrom('views_definitions as v')
      .select('v.id')
      .whereRef('v.folder_id', '=', 'f.id')
      .where('v.visibility', '!=', 'private')
      .where(reachable(ctx))))
  }
  return (await q.execute()).map(r => ({ id: r.id, name: r.name, position: r.position, open: r.opened_by !== null }))
}

const uuidSchema = z.string().uuid()

/** A route's folder id; 404 for anything that can't be one. */
export function parseFolderId(raw: unknown): string {
  const id = uuidSchema.safeParse(raw)
  if (!id.success) throw createError({ statusCode: 404, statusMessage: 'Folder not found' })
  return id.data
}

async function requireFolder(tx: Tx, folderId: string): Promise<{ id: string, name: string }> {
  const folder = await tx.selectFrom('views_folders').select(['id', 'name']).where('id', '=', folderId).executeTakeFirst()
  if (!folder) throw createError({ statusCode: 404, statusMessage: 'Folder not found' })
  return folder
}

/** Adds a folder after the others; returns its id. */
export async function createFolder(tx: Tx, ctx: TenantContext, name: string): Promise<string> {
  requirePinPermission(ctx)
  const { n, last } = await tx
    .selectFrom('views_folders')
    .select(eb => [eb.fn.countAll<string>().as('n'), eb.fn.max('position').as('last')])
    .executeTakeFirstOrThrow()
  if (Number(n) >= VIEWS_FOLDERS_MAX) {
    throw createError({ statusCode: 400, statusMessage: `An org keeps up to ${VIEWS_FOLDERS_MAX} folders` })
  }
  const { lastView } = await tx
    .selectFrom('views_definitions')
    .select(eb => eb.fn.max('list_position').as('lastView'))
    .where('folder_id', 'is', null)
    .executeTakeFirstOrThrow()
  const { id } = await tx.insertInto('views_folders')
    .values({ name: viewsFolderNameSchema.parse(name), position: Math.max(last ?? -1, lastView ?? -1) + 1, created_by: ctx.userId })
    .returning('id')
    .executeTakeFirstOrThrow()
  return id
}

export async function renameFolder(tx: Tx, ctx: TenantContext, folderId: string, name: string): Promise<void> {
  requirePinPermission(ctx)
  await requireFolder(tx, folderId)
  await tx.updateTable('views_folders').set({ name: viewsFolderNameSchema.parse(name) }).where('id', '=', folderId).execute()
}

const collator = new Intl.Collator(undefined, { sensitivity: 'base', numeric: true })

/**
 * A list's folders and views in their order: the top of the Everyone and
 * Teams lists (`folderId` null), or one folder's views. Private views are in
 * no list. Placed items come first by position; the rest follow by name.
 */
async function listItems(tx: Tx, folderId: string | null) {
  const views = await tx
    .selectFrom('views_definitions')
    .select(['id', 'name', 'list_position as position'])
    .where('visibility', '!=', 'private')
    .where('folder_id', folderId === null ? 'is' : '=', folderId)
    .execute()
  const folders = folderId === null
    ? await tx.selectFrom('views_folders').select(['id', 'name', 'position']).execute()
    : []
  return [
    ...folders.map(f => ({ kind: 'folder' as const, ...f })),
    ...views.map(v => ({ kind: 'view' as const, ...v }))
  ].sort((a, b) => {
    if (a.position !== null && b.position !== null && a.position !== b.position) return a.position - b.position
    if (a.position !== null && b.position === null) return -1
    if (a.position === null && b.position !== null) return 1
    return collator.compare(a.name, b.name)
  })
}

/**
 * Puts a list's items in the order given: the top of the Everyone and Teams
 * lists (`folderId` null), or one folder's views. Items left out keep their
 * order, after those given, so arranging one list leaves the other's order
 * as it was.
 */
export async function arrangeList(tx: Tx, ctx: TenantContext, folderId: string | null, items: ViewsListItem[]): Promise<void> {
  requirePinPermission(ctx)
  if (folderId !== null) await requireFolder(tx, folderId)
  const current = await listItems(tx, folderId)
  const keyOf = (i: ViewsListItem) => `${i.kind}:${i.id}`
  const byKey = new Map(current.map(i => [keyOf(i), i]))
  const given = [...new Set(items.map(keyOf))].filter(k => byKey.has(k))
  const order = [...given, ...current.map(keyOf).filter(k => !given.includes(k))]
  for (const [position, key] of order.entries()) {
    const item = byKey.get(key)!
    if (item.position === position) continue
    if (item.kind === 'folder') {
      await tx.updateTable('views_folders').set({ position }).where('id', '=', item.id).execute()
    } else {
      await tx.updateTable('views_definitions').set({ list_position: position }).where('id', '=', item.id).execute()
    }
  }
}

/** Deletes a folder; its views go back to the main list. */
export async function deleteFolder(tx: Tx, ctx: TenantContext, folderId: string): Promise<void> {
  requirePinPermission(ctx)
  await requireFolder(tx, folderId)
  await tx.deleteFrom('views_folders').where('id', '=', folderId).execute()
}

/**
 * Puts a view the caller can open in a folder, or takes it out with null.
 * Built-in and private views stay out of folders.
 */
export async function setViewFolder(tx: Tx, ctx: TenantContext, viewId: string, folderId: string | null): Promise<void> {
  requirePinPermission(ctx)
  if (isBuiltInViewId(viewId)) {
    throw createError({ statusCode: 400, statusMessage: 'Built-in views can\'t go in a folder' })
  }
  const { view } = await requireView(tx, ctx, viewId, 'view')
  if (folderId !== null) {
    if (view.visibility === 'private') {
      throw createError({ statusCode: 400, statusMessage: 'Only a view open to Everyone or a team can go in a folder' })
    }
    await requireFolder(tx, folderId)
  }
  if (view.folder_id === folderId) return
  // A view lands unplaced in its new list, after the placed ones.
  await tx.updateTable('views_definitions').set({ folder_id: folderId, list_position: null }).where('id', '=', viewId).execute()
}

/** Keeps a folder expanded or collapsed for the caller. */
export async function setFolderOpen(tx: Tx, ctx: TenantContext, folderId: string, open: boolean): Promise<void> {
  if (!(await listFolders(tx, ctx)).some(f => f.id === folderId)) {
    throw createError({ statusCode: 404, statusMessage: 'Folder not found' })
  }
  if (open) {
    await tx.insertInto('views_folders_open')
      .values({ user_id: ctx.userId, folder_id: folderId })
      .onConflict(oc => oc.columns(['user_id', 'folder_id']).doNothing())
      .execute()
  } else {
    await tx.deleteFrom('views_folders_open').where('user_id', '=', ctx.userId).where('folder_id', '=', folderId).execute()
  }
}
