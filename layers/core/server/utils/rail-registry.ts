// Rail entries. An app shows in the AppRail as one entry built from its
// `registerApp` record unless it registers rail items via
// `registerRailItem({ appId, id, title, path, ... })`; then the rail shows those
// items instead, so one app can contribute several top-level entries. An item
// shows while its app is on for the org (or user) and the caller holds
// `requiredPermission`. Items and apps share one `order` scale, so a host's
// items and an installed app's entry interleave. An org app's item sits under
// its app's category heading unless it names its own `category`.

import { getAppCategories } from './app-categories'

export interface RailItem {
  appId: string
  // Unique within the app.
  id: string
  title: string
  // Single-tenant shape (`/pt/campaigns`) or `/@:orgSlug/...`.
  path: string
  icon?: string
  requiredPermission?: string
  order?: number
  // A registered category (app-categories.ts) to show an org app's item under
  // instead of its app's. Ignored for personal apps and with headings off.
  category?: string
}

export interface RailFeedItem {
  id: string
  title: string
  path: string
  icon?: string
  order?: number
  category?: string
}

const _items = new Map<string, RailItem>()
const _warnedCategories = new Set<string>()

export function registerRailItem(item: RailItem): void {
  if (!item || typeof item.appId !== 'string' || item.appId.length === 0) return
  if (typeof item.id !== 'string' || item.id.length === 0) return
  if (typeof item.path !== 'string' || item.path.length === 0) return
  const category = typeof item.category === 'string' && item.category.length > 0 ? item.category : undefined
  _items.set(`${item.appId}:${item.id}`, { ...item, category })
}

// Categories register from Nitro plugins in any order, so the check runs when
// the feed is built, not at registration.
function warnUnknownCategory(item: RailItem): void {
  if (!item.category || process.env.NODE_ENV === 'production') return
  const key = `${item.appId}:${item.id}`
  if (_warnedCategories.has(key) || getAppCategories().some(c => c.id === item.category)) return
  _warnedCategories.add(key)
  console.warn(`[rail] item ${key} names category '${item.category}', which isn't registered; it stays under its app's heading`)
}

export function getRailItems(appId: string): RailItem[] {
  return [..._items.values()]
    .filter(i => i.appId === appId)
    .sort((a, b) => {
      const ao = a.order ?? 100
      const bo = b.order ?? 100
      if (ao !== bo) return ao - bo
      return a.title.localeCompare(b.title)
    })
}

// The app's rail items the caller may see, with `:orgSlug` filled in.
// Undefined when the app registers none, so the rail shows the app itself.
export function railItemsFor(appId: string, perms: ReadonlySet<string>, orgSlug?: string): RailFeedItem[] | undefined {
  const items = getRailItems(appId)
  if (items.length === 0) return undefined
  return items
    .filter(i => !i.requiredPermission || perms.has(i.requiredPermission))
    .map((i) => {
      warnUnknownCategory(i)
      return {
        id: i.id,
        title: i.title,
        path: orgSlug ? i.path.replace(':orgSlug', orgSlug) : i.path,
        icon: i.icon,
        order: i.order,
        category: i.category
      }
    })
}

export function __resetRailRegistryForTests(): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('__resetRailRegistryForTests is not callable in production')
  }
  _items.clear()
  _warnedCategories.clear()
}
