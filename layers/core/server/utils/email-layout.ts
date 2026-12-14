// The layout for system email: a banner naming the site (with its logo) and the
// email's title, then a bordered white card, then the site's small print. Core's
// own templates and any layer's notices (a receipt, an alert) use it so they
// look alike. Mail a person writes to someone (a reply from the team) shouldn't:
// a banner makes a personal message read as automated. A host replaces the
// whole layout with `registerEmailLayout`.
//
// The look (name, logo, colour, footer) comes from the host's `app.config`
// `email` key, overridden by the host admin and then by an org; see
// email-look.ts, whose `renderSystemEmailFor(orgId, input)` is what layers call.

// What heads the banner. Without a logo, every choice shows the name.
export const EMAIL_BANNERS = ['logo_and_name', 'logo_beside_name', 'logo_only', 'name_only'] as const
export type EmailBanner = typeof EMAIL_BANNERS[number]

export interface EmailLook {
  /** Heads the banner; the site's name when empty. */
  name: string
  /** A PNG, JPEG or GIF at a permanent public URL, shown in the banner. */
  logoUrl: string | null
  /** How the logo and name sit in the banner. */
  banner: EmailBanner
  /** The banner, button and accents, as #rrggbb. */
  color: string
  /** Small print under the card: who sent it, an address, a contact. */
  footer: string
}

export type EmailLookOverrides = Partial<EmailLook>

export const DEFAULT_EMAIL_COLOR = '#111827'

const HEX = /^#[0-9a-f]{6}$/i

// Keeps only well-formed fields, so a stored or configured value can't break
// the layout. An empty value means "not set".
export function parseEmailLookOverrides(value: unknown): EmailLookOverrides {
  const v = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>
  const out: EmailLookOverrides = {}
  if (typeof v.name === 'string' && v.name.trim()) out.name = v.name.trim().slice(0, 80)
  if (typeof v.logoUrl === 'string' && /^https?:\/\//i.test(v.logoUrl)) out.logoUrl = v.logoUrl
  if (typeof v.color === 'string' && HEX.test(v.color.trim())) out.color = v.color.trim().toLowerCase()
  if (typeof v.footer === 'string' && v.footer.trim()) out.footer = v.footer.trim().slice(0, 500)
  if (typeof v.banner === 'string' && (EMAIL_BANNERS as readonly string[]).includes(v.banner)) out.banner = v.banner as EmailBanner
  return out
}

export function mergeEmailLook(base: EmailLook, ...overrides: EmailLookOverrides[]): EmailLook {
  return Object.assign({ ...base }, ...overrides)
}

// The host's defaults from `app.config` (`email: { name, logoUrl, color, footer, banner }`).
export function codeEmailLook(): EmailLook {
  let configured: unknown
  try {
    configured = (useAppConfig() as { email?: unknown }).email
  } catch {
    configured = undefined
  }
  return mergeEmailLook({ name: '', logoUrl: null, color: DEFAULT_EMAIL_COLOR, footer: '', banner: 'logo_and_name' }, parseEmailLookOverrides(configured))
}

function luminance(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
  })
  return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (hi! + 0.05) / (lo! + 0.05)
}

const INK = '#111827'
const WHITE = '#ffffff'

// White or dark text, whichever reads better on `background`.
export function emailTextOn(background: string): string {
  return contrast(background, WHITE) >= contrast(background, INK) ? WHITE : INK
}

export type EmailStyles = typeof emailStyles

export const emailStyles = {
  container: 'font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px;',
  header: `background-color: ${DEFAULT_EMAIL_COLOR}; color: ${WHITE}; padding: 30px; border-radius: 10px 10px 0 0; text-align: center;`,
  content: 'background: white; padding: 30px; border: 1px solid #e5e7eb; border-top: none; border-radius: 0 0 10px 10px;',
  footer: 'text-align: center; margin-top: 20px; color: #6b7280; font-size: 12px; line-height: 1.5;',
  infoBox: `background: #f3f4f6; border-left: 4px solid ${DEFAULT_EMAIL_COLOR}; padding: 15px; margin: 20px 0; border-radius: 0 5px 5px 0;`,
  button: `background-color: ${DEFAULT_EMAIL_COLOR}; color: ${WHITE}; padding: 12px 24px; text-decoration: none; border-radius: 5px; display: inline-block;`,
  paragraph: 'color: #666; line-height: 1.6;',
  small: 'color: #666; line-height: 1.6; margin-top: 20px; font-size: 14px;',
  link: `color: ${DEFAULT_EMAIL_COLOR}; text-decoration: underline; word-break: break-all;`,
  itemLink: `color: ${DEFAULT_EMAIL_COLOR}; text-decoration: underline;`
}

// The styles in `look`'s colour. Links keep a dark colour when the accent is
// too light to read on white.
export function emailStylesFor(look: EmailLook): EmailStyles {
  const accent = HEX.test(look.color) ? look.color : DEFAULT_EMAIL_COLOR
  const onAccent = emailTextOn(accent)
  const link = contrast(accent, WHITE) >= 4.5 ? accent : INK
  return {
    ...emailStyles,
    header: `background-color: ${accent}; color: ${onAccent}; padding: 30px; border-radius: 10px 10px 0 0; text-align: center;`,
    infoBox: `background: #f3f4f6; border-left: 4px solid ${accent}; padding: 15px; margin: 20px 0; border-radius: 0 5px 5px 0;`,
    button: `background-color: ${accent}; color: ${onAccent}; padding: 12px 24px; text-decoration: none; border-radius: 5px; display: inline-block;`,
    link: `color: ${link}; text-decoration: underline; word-break: break-all;`,
    itemLink: `color: ${link}; text-decoration: underline;`
  }
}

// For every value put into an email's HTML, in text and in attributes alike.
export function escapeEmailHtml(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' }[c]!))
}

function escapeLines(value: string): string {
  return escapeEmailHtml(value).replace(/\r?\n/g, '<br>')
}

function siteName(): string {
  try {
    return String(useRuntimeConfig().appName || process.env.APP_NAME || '')
  } catch {
    return process.env.APP_NAME || ''
  }
}

// The banner's logo, name and title, arranged as `look.banner` says.
function banner(look: EmailLook, s: EmailStyles, name: string, title: string): string {
  const logoUrl = look.banner === 'name_only' ? null : look.logoUrl
  const heading = `<h1 style="margin: 0; font-size: 24px;">${escapeEmailHtml(name)}</h1>`
  const subtitle = `<p style="margin: 10px 0 0 0; opacity: 0.9;">${escapeEmailHtml(title)}</p>`
  const img = (height: number, style: string) => `<img src="${escapeEmailHtml(logoUrl)}" alt="${look.banner === 'logo_only' ? escapeEmailHtml(name) : ''}" height="${height}" style="display: block; height: ${height}px; max-width: 240px; border: 0; ${style}">`
  if (!logoUrl) return `<div style="${s.header}">${heading}${subtitle}</div>`
  if (look.banner === 'logo_beside_name') {
    return `<div style="${s.header} text-align: left;">
          <table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr>
            <td style="vertical-align: middle; padding-right: 14px;">${img(48, '')}</td>
            <td style="vertical-align: middle;">${heading}</td>
          </tr></table>
          ${subtitle}
        </div>`
  }
  if (look.banner === 'logo_only') return `<div style="${s.header}">${img(64, 'margin: 0 auto;')}${subtitle}</div>`
  return `<div style="${s.header}">${img(48, 'margin: 0 auto 14px auto;')}${heading}${subtitle}</div>`
}

// The banner, card and footer around `contentHtml`, which the caller has built
// and escaped. `brand` heads the banner in place of the look's name.
export function wrapSystemEmail(title: string, contentHtml: string, brand?: string, look: EmailLook = codeEmailLook()): string {
  const s = emailStylesFor(look)
  const name = brand || look.name || siteName() || 'App'
  const footer = look.footer ? `<div style="${s.footer}">${escapeLines(look.footer)}</div>` : ''
  return `
      <div style="${s.container}">
        ${banner(look, s, name, title)}
        <div style="${s.content}">
          ${contentHtml}
        </div>
        ${footer}
      </div>
    `
}

/** A run of text in a paragraph or footnote: plain, bold, or a link. */
export type EmailInline = string | { text: string, strong?: boolean, url?: string }
/** Plain text, or runs of it; line breaks are kept. */
export type EmailText = string | EmailInline[]

export interface EmailList {
  /** Heads the list, such as an app's name and count. */
  heading?: string
  items: Array<{ text: string, url?: string }>
}

export interface EmailSection {
  /** Heads the section, such as an org's name. */
  heading?: string
  lists: EmailList[]
}

// What an email says, without how it looks. A layout turns it into HTML and
// plain text, escaping every value.
export interface EmailContent {
  /** Under the banner's name; usually the subject. */
  title: string
  /** The line inboxes show after the subject. */
  preview?: string
  /** Heads the banner in place of the look's name (the product the reader knows). */
  brand?: string
  greeting?: string
  /** One paragraph each. */
  paragraphs?: EmailText[]
  /** Labelled text in a grey box before the action, such as what the person wrote. */
  details?: Array<{ label?: string, text: string }>
  /** Lists of links, such as a digest's notifications. */
  sections?: EmailSection[]
  /** One button, with its link spelled out under it for clients that drop buttons. */
  action?: { label: string, url: string }
  /** Small print at the end of the card. */
  footnote?: EmailText
}

export type SystemEmailInput = EmailContent

export interface EmailLayoutContext {
  look: EmailLook
  /** The site's name, for a layout that shows it when the look has none. */
  siteName: string
}

export type EmailLayout = (content: EmailContent, ctx: EmailLayoutContext) => { html: string, text: string }

let registeredLayout: EmailLayout | null = null

// Replaces the default layout for every system email: core's templates,
// notifications and layers' notices. Call from a Nitro plugin; null restores
// the default.
export function registerEmailLayout(layout: EmailLayout | null): void {
  registeredLayout = layout
}

function inlinesOf(value: EmailText): EmailInline[] {
  return typeof value === 'string' ? [value] : value
}

function inlineHtml(value: EmailText, linkStyle: string): string {
  return inlinesOf(value).map((part) => {
    if (typeof part === 'string') return escapeLines(part)
    let html = escapeLines(part.text)
    if (part.strong) html = `<strong>${html}</strong>`
    if (part.url) html = `<a href="${escapeEmailHtml(part.url)}" style="${linkStyle}">${html}</a>`
    return html
  }).join('')
}

function inlineText(value: EmailText): string {
  return inlinesOf(value).map((part) => {
    if (typeof part === 'string') return part
    return part.url && part.url !== part.text ? `${part.text} (${part.url})` : part.text
  }).join('')
}

function listedSections(content: EmailContent): EmailSection[] {
  return (content.sections ?? [])
    .map(section => ({ ...section, lists: section.lists.filter(list => list.items.length > 0) }))
    .filter(section => section.lists.length > 0)
}

// The plain-text part of `content`: the same parts, in the same order, as the
// default layout's HTML.
export function renderEmailText(content: EmailContent, look: EmailLook = codeEmailLook()): string {
  const details = content.details?.filter(d => d.text.trim()) ?? []
  const sections = listedSections(content).map(section => [
    section.heading?.toUpperCase(),
    ...section.lists.map(list => [
      list.heading,
      ...list.items.map(item => `- ${item.text}${item.url ? `: ${item.url}` : ''}`)
    ].filter(Boolean).join('\n'))
  ].filter(Boolean).join('\n\n'))

  const text = [
    content.greeting,
    ...(content.paragraphs ?? []).map(inlineText),
    details.map(d => (d.label ? `${d.label}:\n${d.text}` : d.text)).join('\n\n'),
    ...sections,
    content.action ? `${content.action.label}: ${content.action.url}` : '',
    content.footnote ? inlineText(content.footnote) : '',
    look.footer ? `--\n${look.footer}` : ''
  ].filter(Boolean).join('\n\n')
  return `${text}\n`
}

// A whole HTML document around `bodyHtml`. The light colour scheme keeps
// clients from inverting the email in dark mode; `preview` is the hidden line
// inboxes show after the subject.
export function emailDocument(title: string, bodyHtml: string, preview?: string): string {
  const preheader = preview
    ? `<div style="display: none; max-height: 0; overflow: hidden; mso-hide: all;">${escapeEmailHtml(preview)}</div>\n`
    : ''
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">
<meta name="supported-color-schemes" content="light">
<title>${escapeEmailHtml(title)}</title>
</head>
<body style="margin: 0; padding: 0;">
${preheader}${bodyHtml}
</body>
</html>
`
}

// Core's layout: the banner, card and footer.
export function defaultEmailLayout(content: EmailContent, ctx: EmailLayoutContext): { html: string, text: string } {
  const { look } = ctx
  const s = emailStylesFor(look)
  const paragraphs = content.paragraphs?.filter(p => inlineText(p)) ?? []
  const details = content.details?.filter(d => d.text.trim()) ?? []

  const parts: string[] = []
  if (content.greeting) parts.push(`<h2 style="color: #333; margin-top: 0;">${escapeEmailHtml(content.greeting)}</h2>`)
  for (const p of paragraphs) parts.push(`<p style="${s.paragraph}">${inlineHtml(p, s.itemLink)}</p>`)
  if (details.length > 0) {
    const rows = details.map((d, i) => {
      const label = d.label ? `<strong style="color: #333;">${escapeEmailHtml(d.label)}</strong><br>` : ''
      const margin = i === details.length - 1 ? '0' : '0 0 12px 0'
      return `<p style="margin: ${margin}; color: #666; line-height: 1.6;">${label}${escapeLines(d.text)}</p>`
    }).join('')
    parts.push(`<div style="${s.infoBox}">${rows}</div>`)
  }
  for (const section of listedSections(content)) {
    if (section.heading) parts.push(`<div style="margin: 20px 0 4px; font-size: 16px; font-weight: 700; color: #111827; border-bottom: 1px solid #ddd; padding-bottom: 4px;">${escapeEmailHtml(section.heading)}</div>`)
    for (const list of section.lists) {
      const heading = list.heading ? `<div style="margin: 12px 0 0; font-weight: 600; color: #333;">${escapeEmailHtml(list.heading)}</div>` : ''
      const items = list.items.map(item => item.url
        ? `<li><a href="${escapeEmailHtml(item.url)}" style="${s.itemLink}">${escapeEmailHtml(item.text)}</a></li>`
        : `<li>${escapeEmailHtml(item.text)}</li>`).join('')
      parts.push(`${heading}<ul style="color: #666; line-height: 1.6; margin: 4px 0 12px; padding-left: 20px;">${items}</ul>`)
    }
  }
  if (content.action) {
    const url = escapeEmailHtml(content.action.url)
    parts.push(`
    <div style="text-align: center; margin-top: 30px;">
      <a href="${url}" style="${s.button}">${escapeEmailHtml(content.action.label)}</a>
    </div>
    <p style="${s.small}">
      If the button doesn't work, copy and paste this link into your browser:
      <br>
      <a href="${url}" style="${s.link}">${url}</a>
    </p>`)
  }
  if (content.footnote) parts.push(`<p style="${s.small}">${inlineHtml(content.footnote, s.itemLink)}</p>`)

  return {
    html: emailDocument(content.title, wrapSystemEmail(content.title, parts.join('\n'), content.brand, look), content.preview),
    text: renderEmailText(content, look)
  }
}

// A complete system email in the registered layout, or the default one.
export function renderSystemEmail(content: EmailContent, look: EmailLook = codeEmailLook()): { html: string, text: string } {
  return (registeredLayout ?? defaultEmailLayout)(content, { look, siteName: siteName() })
}
