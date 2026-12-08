// The layout for system email: a banner naming the site (with its logo) and the
// email's title, then a bordered white card, then the site's small print. Core's
// own templates and any layer's notices (a receipt, an alert) use it so they
// look alike. Mail a person writes to someone (a reply from the team) shouldn't:
// a banner makes a personal message read as automated.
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
  link: `color: ${DEFAULT_EMAIL_COLOR}; text-decoration: underline; word-break: break-all;`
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
    link: `color: ${link}; text-decoration: underline; word-break: break-all;`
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

export interface SystemEmailInput {
  /** Under the banner's name; usually the subject. */
  title: string
  /** Heads the banner in place of the look's name (the product the reader knows). */
  brand?: string
  greeting?: string
  /** Plain text, one paragraph each; line breaks are kept. */
  paragraphs?: string[]
  /** One button, with its link spelled out under it for clients that drop buttons. */
  action?: { label: string, url: string }
  /** Labelled text in a grey box before the action, such as what the person wrote. */
  details?: Array<{ label?: string, text: string }>
  /** Small print at the end of the card. */
  footnote?: string
}

// A complete system email from plain text: everything given is escaped.
export function renderSystemEmail(input: SystemEmailInput, look: EmailLook = codeEmailLook()): { html: string, text: string } {
  const s = emailStylesFor(look)
  const paragraphs = input.paragraphs?.filter(Boolean) ?? []
  const details = input.details?.filter(d => d.text.trim()) ?? []

  const parts: string[] = []
  if (input.greeting) parts.push(`<h2 style="color: #333; margin-top: 0;">${escapeEmailHtml(input.greeting)}</h2>`)
  for (const p of paragraphs) parts.push(`<p style="${s.paragraph}">${escapeLines(p)}</p>`)
  if (details.length > 0) {
    const rows = details.map((d, i) => {
      const label = d.label ? `<strong style="color: #333;">${escapeEmailHtml(d.label)}</strong><br>` : ''
      const margin = i === details.length - 1 ? '0' : '0 0 12px 0'
      return `<p style="margin: ${margin}; color: #666; line-height: 1.6;">${label}${escapeLines(d.text)}</p>`
    }).join('')
    parts.push(`<div style="${s.infoBox}">${rows}</div>`)
  }
  if (input.action) {
    const url = escapeEmailHtml(input.action.url)
    parts.push(`
    <div style="text-align: center; margin-top: 30px;">
      <a href="${url}" style="${s.button}">${escapeEmailHtml(input.action.label)}</a>
    </div>
    <p style="${s.small}">
      If the button doesn't work, copy and paste this link into your browser:
      <br>
      <a href="${url}" style="${s.link}">${url}</a>
    </p>`)
  }
  if (input.footnote) parts.push(`<p style="${s.small}">${escapeLines(input.footnote)}</p>`)

  const text = [
    input.greeting,
    ...paragraphs,
    details.map(d => (d.label ? `${d.label}:\n${d.text}` : d.text)).join('\n\n'),
    input.action ? `${input.action.label}: ${input.action.url}` : '',
    input.footnote,
    look.footer ? `--\n${look.footer}` : ''
  ].filter(Boolean).join('\n\n')

  return { html: wrapSystemEmail(input.title, parts.join('\n'), input.brand, look), text: `${text}\n` }
}
