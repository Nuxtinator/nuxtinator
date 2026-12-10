// Shapes the feedback pages get from the feedback API.

// The page a person sent feedback from, when it is safe to open as a link
// (http or https only); older items may hold other schemes.
export function httpPageUrl(url: unknown): string | null {
  if (typeof url !== 'string' || !url) return null
  try {
    const protocol = new URL(url).protocol
    return protocol === 'http:' || protocol === 'https:' ? url : null
  } catch {
    return null
  }
}

export interface FeedbackProject {
  id: string
  name: string
  description: string | null
  allowed_origins: string[]
  post_meta: Record<string, any>
  // 'org' or 'teams'; `teams` lists the teams a 'teams' project is limited to.
  visibility: string
  teams: { id: string, name: string, archived: boolean }[]
  counts: { open: number, new: number, unread: number }
}

export interface FeedbackInboxItem {
  id: string
  title: string
  status: string | null
  type: string | null
  createdAt: string
  closedAt: string | null
  lastActivityAt: string
  unread: boolean
  messageCount: number
  /** A reply to the person is saved, waiting to be reviewed and sent. */
  hasDraft: boolean
  lastMessage: { direction: 'in' | 'out', body: string, author: string } | null
  excerpt: string
  assigneeIds: string[]
  source: string
  submitter: { id: string | null, name: string, email: string | null } | null
  /** The team member who added it; null for what came in through the widget or email. */
  creator: { id: string, name: string } | null
}

export interface FeedbackInboxPage {
  items: FeedbackInboxItem[]
  hasMore: boolean
  counts: { open: number, pending: number, in_progress: number, closed: number }
}

export interface FeedbackMessage {
  id: string
  direction: 'in' | 'out'
  authorUserId: string | null
  authorName: string
  body: string
  via: 'widget' | 'email' | 'link' | 'team'
  sentTo: string | null
  /** The message as written, when it is rich text. */
  markdown: string | null
  /** `resolution`: the team's message that marked the item done. */
  kind: 'message' | 'resolution'
  images: Array<{ id: string, name: string, mime: string, size: number, url: string }>
  createdAt: string
}

export interface FeedbackItemInfo {
  type: string | null
  projectId: string | null
  source: string
  createdAt: string
  submission: {
    problem_description?: string
    suggested_fix?: string
    page_url?: string
    page_path?: string
    locale?: string
    referrer?: string
    client_context?: Record<string, unknown>
  }
  images: Array<{ id: string, name: string, mime: string, size: number, url: string }>
  submitter: {
    id: string | null
    name: string
    email: string | null
    linkUrl: string | null
    openCount: number
    itemCount: number
    /** CRM contacts holding their address that the caller can open. */
    contacts: Array<{ id: string, name: string }>
    /** What the caller may do to put them in the CRM; both false once a contact holds their address. */
    contactActions: { create: boolean, link: boolean }
  } | null
  /** The team member who added it; null for what came in through the widget or email. */
  creator: { id: string, name: string } | null
}

/** A feedback item listed on a CRM contact's page. */
export interface FeedbackContactItem {
  id: string
  name: string
  status: string | null
  type: string | null
  projectId: string
  projectName: string
  createdAt: string
  closedAt: string | null
}

export interface FeedbackBoardUser {
  id: string
  display_name: string | null
  avatar: string
}

/** Type keys and how a type reads on a row. */
export const FEEDBACK_TYPES: Record<string, { label: string, color: 'error' | 'info' | 'neutral' }> = {
  bug: { label: 'Bug', color: 'error' },
  idea: { label: 'Idea', color: 'info' },
  feature: { label: 'Feature', color: 'info' },
  task: { label: 'Task', color: 'neutral' },
  artifact: { label: 'Artifact', color: 'neutral' }
}

/** Status keys and how a status reads on a row. */
export const FEEDBACK_STATUSES: Record<string, { label: string, color: 'primary' | 'warning' | 'neutral' | 'info' | 'success' }> = {
  new: { label: 'New', color: 'primary' },
  pending: { label: 'Pending', color: 'warning' },
  discuss: { label: 'Discuss', color: 'neutral' },
  todo: { label: 'Todo', color: 'info' },
  doing: { label: 'Doing', color: 'info' },
  done: { label: 'Done', color: 'success' },
  archive: { label: 'Archive', color: 'neutral' }
}
