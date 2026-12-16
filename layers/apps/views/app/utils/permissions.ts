export const VIEWS_PERMISSIONS = [
  'views.use',
  'views.all_teams',
  'views.pin'
] as const

export type ViewsPermission = typeof VIEWS_PERMISSIONS[number]

export const VIEWS_PERMISSION_META: Record<string, { title: string, description: string }> = {
  'views.use': {
    title: 'Use Views',
    description: 'Open the Views app and create boards and tables. What each view shows is still governed by record permissions.'
  },
  'views.all_teams': {
    title: 'Share with any team',
    description: 'Open a view to any team in the org, not only teams you are on.'
  },
  'views.pin': {
    title: 'Pin views for the org',
    description: 'Pin views open to everyone at the top of every member\'s Views page, arrange them, and group views in folders.'
  }
}

export const VIEWS_DEFAULT_GRANTS: Record<'member' | 'admin', ViewsPermission[]> = {
  member: ['views.use'],
  admin: [...VIEWS_PERMISSIONS]
}

declare module '#permissions' {
  interface PermissionRegistry extends Record<ViewsPermission, true> {}
}
