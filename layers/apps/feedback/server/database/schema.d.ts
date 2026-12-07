import type { ColumnType, Generated } from 'kysely'

export type FeedbackPostType = 'task' | 'feature' | 'bug' | 'artifact' | 'feedback'
export type FeedbackAttachmentKind = 'screenshot' | 'attachment'
export type FeedbackProjectVisibility = 'org' | 'teams'

export interface ProjectsTable {
  id: Generated<string>
  name: string
  description: string | null
  is_expanded: Generated<boolean>
  allowed_origins: Generated<string[]>
  post_meta: Generated<Record<string, any>>
  visibility: Generated<FeedbackProjectVisibility>
  created_at: ColumnType<Date, string | Date | undefined, string | Date>
  updated_at: ColumnType<Date, string | Date | undefined, string | Date>
}

export interface FeedbackProjectTeamsTable {
  container_id: string
  group_id: string
  created_at: ColumnType<Date, string | Date | undefined, string | Date>
}

export interface FeedbackAuthCodesTable {
  id: Generated<string>
  code_hash: string
  user_id: string
  project_id: string
  redirect_origin: string
  code_challenge: string
  token_ciphertext: string
  expires: ColumnType<Date, string | Date, string | Date>
  created_at: ColumnType<Date, string | Date | undefined, string | Date>
}

export interface ColumnsTable {
  id: Generated<string>
  name: string
  position: number
  is_collapsed: Generated<boolean>
  post_meta: Generated<Record<string, any>>
  created_at: ColumnType<Date, string | Date | undefined, string | Date>
  updated_at: ColumnType<Date, string | Date | undefined, string | Date>
}

export interface SwimlanesTable {
  id: Generated<string>
  project_id: string
  name: string
  is_default: Generated<boolean>
  position: Generated<number>
  post_meta: Generated<Record<string, any>>
  created_at: ColumnType<Date, string | Date | undefined, string | Date>
  updated_at: ColumnType<Date, string | Date | undefined, string | Date>
}

export interface CardsTable {
  id: Generated<string>
  project_id: string
  swimlane_id: string
  column_id: string | null
  title: Generated<string>
  post_type: Generated<FeedbackPostType>
  description: string | null
  assignee: string | null
  start_date: ColumnType<Date | string | null, string | Date | null | undefined, string | Date | null>
  due_date: ColumnType<Date | string | null, string | Date | null | undefined, string | Date | null>
  priority: string | null
  is_done: Generated<boolean>
  testing_results: string | null
  post_meta: Generated<Record<string, any>>
  last_moved_at: ColumnType<Date, string | Date | undefined, string | Date>
  /** When the card was copied to a feedback item; null until then. */
  copied_at: ColumnType<Date | null, string | Date | null | undefined, string | Date | null>
  created_at: ColumnType<Date, string | Date | undefined, string | Date>
  updated_at: ColumnType<Date, string | Date | undefined, string | Date>
}

export interface CardColumnHistoryTable {
  id: Generated<string>
  card_id: string
  column_id: string | null
  moved_at: ColumnType<Date, string | Date | undefined, string | Date>
}

export interface FeedbackAttachmentsTable {
  id: Generated<string>
  card_id: string
  kind: FeedbackAttachmentKind
  storage_key: string
  filename: string
  mime_type: string
  size_bytes: number
  created_at: ColumnType<Date, string | Date | undefined, string | Date>
}

export interface FeedbackSubmittersTable {
  id: Generated<string>
  email: string | null
  name: Generated<string>
  user_id: string | null
  link_hash: string
  link_ciphertext: string
  created_at: ColumnType<Date, string | Date | undefined, string | Date>
  updated_at: ColumnType<Date, string | Date | undefined, string | Date>
}

/** What the person wrote, as the widget sent it. Never edited. */
export interface FeedbackSubmission {
  problem_description?: string
  suggested_fix?: string
  page_url?: string
  page_path?: string
  locale?: string
  referrer?: string
  client_context?: Record<string, unknown>
}

export interface FeedbackItemsTable {
  record_id: string
  submitter_id: string | null
  submitter_name: Generated<string>
  submission: ColumnType<FeedbackSubmission, FeedbackSubmission | undefined, FeedbackSubmission>
  // Machine data an agent files with an item (repo, file, dedupe_key, ...).
  meta: ColumnType<Record<string, unknown>, Record<string, unknown> | undefined, Record<string, unknown>>
  source: 'widget' | 'team' | 'mcp' | 'card'
  reply_hash: string | null
  reply_ciphertext: string | null
  legacy_card_id: string | null
  last_inbound_at: ColumnType<Date | null, string | Date | null | undefined, string | Date | null>
  last_activity_at: ColumnType<Date, string | Date | undefined, string | Date>
  created_at: ColumnType<Date, string | Date | undefined, string | Date>
}

export type FeedbackMessageVia = 'widget' | 'email' | 'link' | 'team'
/** `resolution`: the team's message that marked the item done. */
export type FeedbackMessageKind = 'message' | 'resolution'

export interface FeedbackMessagesTable {
  id: Generated<string>
  record_id: string
  direction: 'in' | 'out'
  author_user_id: string | null
  author_label: Generated<string>
  body: string
  via: FeedbackMessageVia
  sent_to: string | null
  kind: Generated<FeedbackMessageKind>
  /** The message as written, when it is rich text; `body` is then its plain text. */
  markdown: string | null
  created_at: ColumnType<Date, string | Date | undefined, string | Date>
}

/** A saved reply to the person, one per item, waiting to be reviewed and sent. */
export interface FeedbackDraftsTable {
  record_id: string
  markdown: string
  /** What sending it does to the item. */
  then_status: 'pending' | 'done' | null
  author_user_id: string | null
  /** The AI app that wrote it through MCP; null when a person saved it. */
  client_name: string | null
  updated_at: ColumnType<Date, string | Date | undefined, string | Date>
}

export interface FeedbackReadsTable {
  record_id: string
  user_id: string
  read_at: ColumnType<Date, string | Date | undefined, string | Date>
}

declare global {
  interface NuxtinatorDatabaseTables {
    feedback_submitters: FeedbackSubmittersTable
    feedback_items: FeedbackItemsTable
    feedback_messages: FeedbackMessagesTable
    feedback_reads: FeedbackReadsTable
    feedback_drafts: FeedbackDraftsTable
    projects: ProjectsTable
    columns: ColumnsTable
    swimlanes: SwimlanesTable
    cards: CardsTable
    card_column_history: CardColumnHistoryTable
    feedback_attachments: FeedbackAttachmentsTable
    feedback_auth_codes: FeedbackAuthCodesTable
    feedback_project_teams: FeedbackProjectTeamsTable
  }
}
