// Turns a team message written as rich text (the records editor's Markdown)
// into what the person who sent the feedback sees: safe HTML for the email and
// their page, and plain text for the email's text part, previews and the
// widget. Raw HTML in the note is shown as text, links open only http(s) and
// mailto, and an image is a file on the record (`![name](attachment:<file
// id>)`), shown through the link `imageUrl` gives for it. People and record
// chips read as their names.

import { Marked, type Tokens } from 'marked'

const ATTACHMENT_RE = /^attachment:([0-9a-f-]{36})$/i
const ATTACHMENT_REF_RE = /\]\(attachment:([0-9a-f-]{36})\)/gi
const MENTION_RE = /\[@\s+([^\]]*)\]/g

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function safeHref(href: string): string | null {
  try {
    const protocol = new URL(href).protocol
    return protocol === 'http:' || protocol === 'https:' || protocol === 'mailto:' ? href : null
  } catch {
    return null
  }
}

/** The file ids of the images a note shows, without repeats. */
export function noteImageFileIds(markdown: string): string[] {
  return [...new Set([...markdown.matchAll(ATTACHMENT_REF_RE)].map(m => m[1]!.toLowerCase()))]
}

/** The note as plain text: no formatting marks, an image as `[Image: name]`. */
export function notePlainText(markdown: string): string {
  return withNames(markdown)
    .replace(/!\[([^\]]*)\]\([^)\s]*\)/g, (_whole, name: string) => `[Image${name ? `: ${name}` : ''}]`)
    .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_whole, text: string, href: string) => text === href ? href : `${text} (${href})`)
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/^(\s*)[-*+]\s+\[([ xX])\]\s+/gm, (_whole, indent: string, mark: string) => `${indent}${mark === ' ' ? '☐' : '☑'} `)
    .replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
    .replace(/(^|[^*\w\\])\*(?!\s)(.+?)(?<!\\)\*(?!\w)/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\\([\\`*_{}[\]()#+\-.!>~|])/g, '$1')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

// A person or record chip, `[@ id="…" label="Name"]`, as its name.
function withNames(markdown: string): string {
  return markdown.replace(MENTION_RE, (_whole, attrs: string) => {
    const label = /(?:^|\s)label="([^"]*)"/.exec(attrs)?.[1] ?? ''
    const char = /(?:^|\s)char="([^"]*)"/.exec(attrs)?.[1]
    return char === '#' ? label : `@${label}`
  })
}

export interface RenderedNote {
  html: string
  text: string
}

export function renderFeedbackNote(markdown: string, imageUrl: (fileId: string) => string | null): RenderedNote {
  const source = withNames(markdown)
  const resolve = (href: string): string | null => {
    const id = ATTACHMENT_RE.exec(href)?.[1]
    if (id) return imageUrl(id.toLowerCase())
    const safe = safeHref(href)
    return safe && !safe.startsWith('mailto:') ? safe : null
  }

  const marked = new Marked({ gfm: true, breaks: true })
  marked.use({
    renderer: {
      html({ text }: Tokens.HTML | Tokens.Tag) {
        return escapeHtml(text)
      },
      link(this: { parser: { parseInline: (t: Tokens.Link['tokens']) => string } }, { href, title, tokens }: Tokens.Link) {
        const inner = this.parser.parseInline(tokens)
        const safe = safeHref(href)
        if (!safe) return inner
        const titleAttr = title ? ` title="${escapeHtml(title)}"` : ''
        return `<a href="${escapeHtml(safe)}"${titleAttr} target="_blank" rel="noopener noreferrer" style="color: #007f45;">${inner}</a>`
      },
      image({ href, text }: Tokens.Image) {
        const url = resolve(href)
        if (!url) return ''
        const alt = escapeHtml(text || 'Image')
        return `<a href="${escapeHtml(url)}" target="_blank" rel="noopener noreferrer"><img src="${escapeHtml(url)}" alt="${alt}" style="max-width: 100%; height: auto; border-radius: 6px; border: 1px solid #e5e7eb;"></a>`
      },
      checkbox({ checked }: Tokens.Checkbox) {
        return checked ? '☑ ' : '☐ '
      }
    }
  })
  const html = marked.parse(source, { async: false }) as string

  const text = source
    .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_whole, name: string, href: string) => {
      const url = resolve(href)
      return url ? `[Image: ${name || 'image'}] ${url}` : ''
    })
    .replace(/\n{3,}/g, '\n\n')
    .trim()

  return { html, text }
}
