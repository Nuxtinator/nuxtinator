// Folders on the landing page: named groups of views, the same for the whole
// org and arranged by people holding views.pin. A view sits in at most one;
// only a view open to Everyone or a team goes in one. A person sees a folder
// only when it holds a view they can open (people with views.pin see them
// all, to arrange them), and each person keeps their own choice of which
// folders are expanded; collapsed is the default.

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
  /** The caller expanded it. */
  open: boolean
}

/** The folders the caller sees, in their order. */
export async function listFolders(tx: Tx, ctx: TenantContext): Promise<ViewsFolder[]> {
  let q = tx
    .selectFrom('views_folders as f')
    .leftJoin('views_folders_open as o', join => join
      .onRef('o.folder_id', '=', 'f.id')
      .on('o.user_id', '=', ctx.userId))
    .select(['f.id', 'f.name', 'o.user_id as opened_by'])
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
  return (await q.execute()).map(r => ({ id: r.id, name: r.name, open: r.opened_by !== null }))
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
  const { id } = await tx.insertInto('views_folders')
    .values({ name: viewsFolderNameSchema.parse(name), position: (last ?? -1) + 1, created_by: ctx.userId })
    .returning('id')
    .executeTakeFirstOrThrow()
  return id
}

export async function renameFolder(tx: Tx, ctx: TenantContext, folderId: string, name: string): Promise<void> {
  requirePinPermission(ctx)
  await requireFolder(tx, folderId)
  await tx.updateTable('views_folders').set({ name: viewsFolderNameSchema.parse(name) }).where('id', '=', folderId).execute()
}

/** Puts the folders in the order given; folders left out keep their order, after those given. */
export async function reorderFolders(tx: Tx, ctx: TenantContext, folderIds: string[]): Promise<void> {
  requirePinPermission(ctx)
  const rows = await tx.selectFrom('views_folders').select('id').orderBy('position', 'asc').orderBy('created_at', 'asc').execute()
  const known = new Set(rows.map(r => r.id))
  const given = [...new Set(folderIds)].filter(id => known.has(id))
  const order = [...given, ...rows.map(r => r.id).filter(id => !given.includes(id))]
  for (const [position, id] of order.entries()) {
    await tx.updateTable('views_folders').set({ position }).where('id', '=', id).execute()
  }
}

/** Moves a folder to `index` (0-based) among the org's folders. */
export async function moveFolder(tx: Tx, ctx: TenantContext, folderId: string, index: number): Promise<void> {
  requirePinPermission(ctx)
  await requireFolder(tx, folderId)
  const ids = (await tx.selectFrom('views_folders').select('id').orderBy('position', 'asc').orderBy('created_at', 'asc').execute())
    .map(r => r.id)
    .filter(id => id !== folderId)
  ids.splice(Math.max(0, Math.min(index, ids.length)), 0, folderId)
  await reorderFolders(tx, ctx, ids)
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
  await tx.updateTable('views_definitions').set({ folder_id: folderId }).where('id', '=', viewId).execute()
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
