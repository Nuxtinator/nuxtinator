// Adds the views tables to the host schema by merging into core's global
// `NuxtinatorDatabaseTables` registry (resolution-independent — see core's
// server/database/schema.ts).
import type { ColumnType, Generated } from 'kysely'

// Code-owned vocabularies (mirrored by CHECK constraints in the migrations).
export type ViewsLayout = 'kanban' | 'table' | 'list' | 'calendar'
export type ViewsVisibility = 'private' | 'org' | 'teams'
export type ViewsShareLevel = 'view' | 'edit'
// A favorite card opens the card's details; a favorite board, the board of what sits under it.
export type ViewsFavoriteKind = 'card' | 'board'

export interface ViewsViewsTable {
  id: Generated<string>
  name: string
  icon: string | null
  // Key into CRM's type registry — types can be code manifests, so no FK.
  record_type_key: string
  visibility: Generated<ViewsVisibility>
  // Everyone's level on an org-wide view; null = 'view'.
  org_level: 'edit' | null
  owner_id: string
  // The landing-page folder it sits in (see views_009).
  folder_id: ColumnType<string | null, string | null | undefined, string | null>
  // Its place in its landing-page list or folder; null = not placed (see views_010).
  list_position: ColumnType<number | null, number | null | undefined, number | null>
  // Only explicit choices (base filter, hand-picked records); shape
  // validated by server/utils/views.ts, defaults live in code.
  definition: Generated<Record<string, unknown>>
  created_at: ColumnType<Date, Date | string | undefined, Date | string>
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>
}

export interface ViewSharesTable {
  view_id: string
  user_id: string
  // 'view' opens the view; 'edit' also edits its tabs. On a hand-picked view
  // the level also applies to its cards.
  level: ViewsShareLevel
  created_at: ColumnType<Date, Date | string | undefined, Date | string>
}

export interface ViewTabsTable {
  id: Generated<string>
  view_id: string
  name: string
  layout: ViewsLayout
  // Fractional index; tabs order by it.
  position: string
  // Only explicit choices (grouping/columns, card fields, filter, sort).
  definition: Generated<Record<string, unknown>>
  created_at: ColumnType<Date, Date | string | undefined, Date | string>
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>
}

// The teams a view with visibility 'teams' opens to.
export interface ViewTeamsTable {
  container_id: string
  group_id: string
  // The team's level; null = 'view'.
  level: 'edit' | null
  created_at: ColumnType<Date, Date | string | undefined, Date | string>
}

// The records added by hand to a view whose tabs show only those.
export interface ViewItemsTable {
  view_id: string
  record_id: string
  // The record was created on this view.
  created_here: Generated<boolean>
  created_at: ColumnType<Date, Date | string | undefined, Date | string>
}

export interface ViewCardsTable {
  view_id: string
  tab_id: string
  record_id: string
  // Custom column key on boards with their own columns; grouping value on
  // field-grouped boards and lists ('' = the "No value" column, and every
  // row of an ungrouped list).
  column_key: Generated<string>
  // Fractional index; null = no manual position yet.
  rank: string | null
  created_at: ColumnType<Date, Date | string | undefined, Date | string>
}

// A value of one of a view's own fields on one record (see views_003).
export interface ViewValuesTable {
  view_id: string
  record_id: string
  field_key: string
  value: unknown
  updated_by: string | null
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>
}

// A built-in board's own choices for the record it stands for (see views_005).
export interface ViewRecordTabsTable {
  record_id: string
  // The built-in tab's stable id; no FK.
  tab_id: string
  // Only explicit choices (sort); shape validated by server/utils/record-tabs.ts.
  definition: Record<string, unknown>
  updated_by: string | null
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>
}

// A placed column of the boards and lists grouped by `field_key` (see views_006).
export interface ViewColumnOrderTable {
  // The stored view it orders; null on a record's built-in board.
  view_id: string | null
  // The record whose built-in board it orders; null on a stored view.
  record_id: string | null
  field_key: string
  column_key: string
  // Fractional index; placed columns order by it.
  position: string
  updated_by: string | null
  updated_at: ColumnType<Date, Date | string | undefined, Date | string>
}

// A person's favorite card or card board (see views_007).
export interface ViewFavoritesTable {
  user_id: string
  kind: ViewsFavoriteKind
  record_id: string
  // A card: the view it opens on, as the client names it. Null on a board.
  view_id: string | null
  created_at: ColumnType<Date, Date | string | undefined, Date | string>
}

// A view pinned for everyone in the org (see views_008).
export interface ViewPinsTable {
  view_id: string
  // Pinned views show in this order, lowest first.
  position: number
  pinned_by: string | null
  created_at: ColumnType<Date, Date | string | undefined, Date | string>
}

// A view a person starred for themselves (see views_008).
export interface ViewStarsTable {
  user_id: string
  view_id: string
  created_at: ColumnType<Date, Date | string | undefined, Date | string>
}

// A folder of views on the landing page, the same for the whole org (see views_009).
export interface ViewFoldersTable {
  id: Generated<string>
  name: string
  // Its place among the folders and views of the landing page's lists, lowest first.
  position: number
  created_by: string | null
  created_at: ColumnType<Date, Date | string | undefined, Date | string>
}

// A folder a person expanded on their landing page (see views_009).
export interface ViewFoldersOpenTable {
  user_id: string
  folder_id: string
  created_at: ColumnType<Date, Date | string | undefined, Date | string>
}

declare global {
  interface NuxtinatorDatabaseTables {
    views_folders: ViewFoldersTable
    views_folders_open: ViewFoldersOpenTable
    views_pins: ViewPinsTable
    views_stars: ViewStarsTable
    views_favorites: ViewFavoritesTable
    views_column_order: ViewColumnOrderTable
    views_record_tabs: ViewRecordTabsTable
    views_values: ViewValuesTable
    views_definitions: ViewsViewsTable
    views_shares: ViewSharesTable
    views_teams: ViewTeamsTable
    views_tabs: ViewTabsTable
    views_items: ViewItemsTable
    views_cards: ViewCardsTable
  }
}

export {}
