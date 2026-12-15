// The layers the landing page lists, in page order. Versions and required layers are read from
// each layer's package.json by build.ts; `needs` adds a dependency the docs promise but package.json doesn't require.

export type Group = 'foundation' | 'platform' | 'apps'

export interface SiteLayer {
  id: string
  dir: string
  group: Group
  icon: string
  pitch: string
  needs?: string[]
}

export const GROUPS: Record<Group, { title: string, kind: string, heading: string }> = {
  apps: { title: 'Apps', kind: 'Optional', heading: 'Ready-made apps' },
  platform: { title: 'Platform', kind: 'Optional', heading: 'What apps stand on' },
  foundation: { title: 'Foundation', kind: 'Always on', heading: 'Sign-in, admin and email' }
}

export const LAYERS: SiteLayer[] = [
  { id: 'core', dir: 'layers/core', group: 'foundation', icon: 'cpu', pitch: 'Sign-in, admin, roles and permissions, the app launcher and the database migrations every project runs on.' },
  { id: 'mail', dir: 'layers/mail', group: 'foundation', icon: 'mail', pitch: 'Sends and receives email through Mailgun, SES, SendGrid or Cloudflare, with bounces and unsubscribes handled.' },

  { id: 'tenancy', dir: 'layers/tenancy', group: 'platform', icon: 'building-2', pitch: 'Many organizations in one app, each with its own members, apps and data kept apart.' },
  { id: 'social-auth', dir: 'layers/social-auth', group: 'platform', icon: 'key-round', pitch: 'Sign in with Google and Apple, on the web and in native apps.' },
  { id: 'oauth', dir: 'layers/oauth', group: 'platform', icon: 'shield-check', pitch: 'Lets other apps connect on a person’s behalf with OAuth 2.1 tokens.' },
  { id: 'mcp', dir: 'layers/mcp', group: 'platform', icon: 'plug', pitch: 'Opens your app to AI assistants as an MCP server.', needs: ['oauth'] },
  { id: 'ai', dir: 'layers/ai', group: 'platform', icon: 'sparkles', pitch: 'One AI backend every layer can use: OpenRouter, Tinfoil, OpenAI or Anthropic.' },
  { id: 'records', dir: 'layers/records', group: 'platform', icon: 'database', pitch: 'Your own record types and fields, with lists, sharing, comments and history.' },
  { id: 'dev', dir: 'layers/dev', group: 'platform', icon: 'flask-conical', pitch: 'A kitchen page of every interface part, for building and testing.' },

  { id: 'messages', dir: 'layers/apps/messages', group: 'apps', icon: 'message-square', pitch: 'Team channels, direct messages, comments and reactions.' },
  { id: 'videos', dir: 'layers/apps/videos', group: 'apps', icon: 'video', pitch: 'Record your screen or camera and share the video.' },
  { id: 'files', dir: 'layers/apps/files', group: 'apps', icon: 'folder', pitch: 'Upload files, write docs, publish small sites and share them by link.' },
  { id: 'feedback', dir: 'layers/apps/feedback', group: 'apps', icon: 'megaphone', pitch: 'A feedback button for any website that drops bug reports and ideas on a board.' },
  { id: 'views', dir: 'layers/apps/views', group: 'apps', icon: 'kanban', pitch: 'Boards, lists and tables over any record type, private or shared.' },
  { id: 'crm', dir: 'layers/apps/crm', group: 'apps', icon: 'contact', pitch: 'Contacts with email and phone channels, consent and suppression.' },
  { id: 'inbox', dir: 'layers/apps/inbox', group: 'apps', icon: 'inbox', pitch: 'A shared email inbox your team triages and answers together.' },
  { id: 'context', dir: 'layers/apps/context', group: 'apps', icon: 'book-open', pitch: 'Portfolios that describe your organization, written by your team and read by AI assistants.' },
  { id: 'helpinator', dir: 'layers/apps/helpinator', group: 'apps', icon: 'bot', pitch: 'An AI help chat for your website that answers from your own pages.' },
  { id: 'list-of-100', dir: 'layers/apps/list-of-100', group: 'apps', icon: 'users', pitch: 'Steward the 100 relationships God has put in your life.' }
]
