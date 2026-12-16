// Records API response shapes, kept out of the composables so server code reaching
// #records/client doesn't type-check composables that rely on Nuxt auto-imports.

import type { RecordsAttachmentValue, RecordsCardLayout } from '#records'
import type { RecordsFieldSetting, RecordsTypeSections } from '../app/utils/field-kinds'

/** A record type as served by GET /api/records/schema/types. */
export interface RecordsTypeSummary {
  key: string
  label: string
  labelSingular: string
  icon: string | null
  hidden: boolean
  custom: boolean
  orphan: boolean
  /** Field key promoted to the status column, or null when the type has none. */
  statusField: string | null
  /** Field key picked to hold why a closed record was closed, or null. */
  closedReasonField: string | null
  /** Date field holding when a record is due (which lets records repeat), or null. */
  dueField: string | null
  /** Whether a record on a shared board becomes visible to the board's viewers. */
  boardsGrantVisibility: boolean
  /** Default card layout boards and tables over this type start from. */
  card: RecordsCardLayout | null
  /** The caller's type-evaluator answers — the server is the only truthful source. */
  canRead: boolean
  canCreate: boolean
  canDelete: boolean
  canViewAll: boolean
}

/** Response of GET /api/records/schema/types/:type/fields. */
export interface RecordsTypeFields {
  sections: RecordsTypeSections
  /** Field key promoted to the status column, or null when the type has none. */
  statusField: string | null
  /** Reason field asked for when closing; null unless the type can be closed with a reason. */
  closedReasonField: string | null
  /** Date field holding when a record is due, or null when its records can't repeat. */
  dueField: string | null
  /** The people records' type (contacts) while it is available, else null. */
  peopleType: string | null
  fields: RecordsFieldSetting[]
}

/**
 * The caller's server-evaluated capabilities for one record. canEdit is the
 * type-level update answer OR an edit-level share on this record; canShare
 * and canDelete are type-level. Per-type role-grant rows make client-side
 * slug checks unreliable — these flags are the only truthful source.
 */
export interface RecordCapabilities {
  canEdit: boolean
  canShare: boolean
  canDelete: boolean
}

/** Record detail as served by GET/POST/PATCH /api/records/entries/:type[/:id]. */
export interface RecordDetail {
  id: string
  typeKey: string
  name: string
  status: string | null
  /** Hydrated values keyed by field key — includes name and status. */
  fields: Record<string, unknown>
  createdAt: string
  updatedAt: string
  createdBy: string | null
  /** The linked user account; its name and email addresses are read-only here. */
  userId: string | null
  /** The files the record's rich text fields show as images. */
  images: RecordsAttachmentValue[]
  capabilities: RecordCapabilities
}
