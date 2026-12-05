// Feedback items are records of the `feedback` type whose permission prefix is
// `feedback`, so the record actions (read, create, update, delete, share,
// view_all) are feedback slugs. `feedback.write` covers the rest of the app:
// projects, and writing to the person who sent an item.
export const FEEDBACK_PERMISSIONS = [
  'feedback.access',
  'feedback.read',
  'feedback.write',
  'feedback.create',
  'feedback.update',
  'feedback.delete',
  'feedback.share',
  'feedback.view_all',
  'feedback.all_teams'
] as const

export type FeedbackPermission = typeof FEEDBACK_PERMISSIONS[number]

export const FEEDBACK_PERMISSION_META: Record<string, { title: string, description: string }> = {
  'feedback.access': {
    title: 'Access Feedback',
    description: 'Required to open the Feedback app.'
  },
  'feedback.read': {
    title: 'Read feedback',
    description: 'View projects and the feedback in them.'
  },
  'feedback.write': {
    title: 'Manage feedback',
    description: 'Create and change projects, and write to the people who sent feedback.'
  },
  'feedback.create': {
    title: 'Add feedback items',
    description: 'File feedback items on a project.'
  },
  'feedback.update': {
    title: 'Edit feedback items',
    description: 'Change an item\'s status, title, fields and team notes.'
  },
  'feedback.delete': {
    title: 'Delete feedback items',
    description: 'Delete feedback items for good.'
  },
  'feedback.share': {
    title: 'Share feedback items',
    description: 'Share a feedback item with someone outside its project.'
  },
  'feedback.view_all': {
    title: 'See all feedback',
    description: 'See every feedback item in the org, on any project.'
  },
  'feedback.all_teams': {
    title: 'Show all teams',
    description: 'See and open every team\'s projects in the org.'
  }
}

export const FEEDBACK_DEFAULT_GRANTS: Record<'member' | 'admin', FeedbackPermission[]> = {
  member: ['feedback.access', 'feedback.read', 'feedback.write', 'feedback.create', 'feedback.update', 'feedback.share'],
  admin: [...FEEDBACK_PERMISSIONS]
}

declare module '#permissions' {
  interface PermissionRegistry extends Record<FeedbackPermission, true> {}
}
