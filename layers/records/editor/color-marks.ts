// Text color and highlight for the rich text editors (a record's description
// and comments, and the meetings layer's notes), with a Markdown form so text
// written by people, the server and agents reads the same:
//
//   ==text==            yellow highlight
//   =={red}text==       highlight in another color
//   {red}text{/red}     colored text
//
// Colors are a small fixed set, so a value pasted from elsewhere can't bring
// in arbitrary styles. Shared by the browser editor and the server's Markdown
// kit (meetings), so it imports nothing but @tiptap/core.
import { Mark, mergeAttributes } from '@tiptap/core'

export const RECORDS_EDITOR_COLORS = ['yellow', 'red', 'teal', 'green', 'purple'] as const
export type RecordsEditorColor = typeof RECORDS_EDITOR_COLORS[number]

export const RECORDS_EDITOR_COLOR_LABELS: Record<RecordsEditorColor, string> = {
  yellow: 'Yellow',
  red: 'Red',
  teal: 'Teal',
  green: 'Green',
  purple: 'Purple'
}

// Translucent backgrounds and mid-tone text read on both light and dark
// surfaces, so one value serves both modes.
export const RECORDS_HIGHLIGHT_BG: Record<RecordsEditorColor, string> = {
  yellow: 'rgba(250, 204, 21, 0.35)',
  red: 'rgba(248, 113, 113, 0.35)',
  teal: 'rgba(45, 212, 191, 0.35)',
  green: 'rgba(74, 222, 128, 0.35)',
  purple: 'rgba(192, 132, 252, 0.35)'
}

export const RECORDS_TEXT_COLOR: Record<RecordsEditorColor, string> = {
  yellow: '#ca8a04',
  red: '#dc2626',
  teal: '#0d9488',
  green: '#16a34a',
  purple: '#9333ea'
}

const COLOR_ALT = RECORDS_EDITOR_COLORS.join('|')

function toColor(value: unknown, fallback: RecordsEditorColor | null): RecordsEditorColor | null {
  return typeof value === 'string' && (RECORDS_EDITOR_COLORS as readonly string[]).includes(value)
    ? value as RecordsEditorColor
    : fallback
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    recordsHighlight: {
      setRecordsHighlight: (color: RecordsEditorColor) => ReturnType
      unsetRecordsHighlight: () => ReturnType
    }
    recordsTextColor: {
      setRecordsTextColor: (color: RecordsEditorColor) => ReturnType
      unsetRecordsTextColor: () => ReturnType
    }
  }
}

export const RecordsHighlight = Mark.create({
  name: 'highlight',

  addAttributes() {
    return {
      color: {
        default: 'yellow',
        parseHTML: el => toColor(el.getAttribute('data-color'), 'yellow'),
        renderHTML: (attrs) => {
          const color = toColor(attrs.color, 'yellow')!
          return { 'data-color': color, 'style': `background-color: ${RECORDS_HIGHLIGHT_BG[color]}; border-radius: 0.2em; padding: 0 0.1em; color: inherit` }
        }
      }
    }
  },

  parseHTML() {
    return [{ tag: 'mark' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['mark', mergeAttributes(HTMLAttributes), 0]
  },

  addCommands() {
    return {
      setRecordsHighlight: color => ({ commands }) => commands.setMark(this.name, { color }),
      unsetRecordsHighlight: () => ({ commands }) => commands.unsetMark(this.name)
    }
  },

  // @tiptap/markdown before 3.32 calls this unbound, leaving this.name undefined, so the mark is named outright.
  parseMarkdown(token, helpers) {
    return helpers.applyMark('highlight', helpers.parseInline(token.tokens || []), { color: toColor(token.color, 'yellow') })
  },

  renderMarkdown(node, helpers) {
    const color = toColor(node.attrs?.color, 'yellow')
    return color === 'yellow' ? `==${helpers.renderChildren(node)}==` : `=={${color}}${helpers.renderChildren(node)}==`
  },

  markdownTokenizer: {
    name: 'highlight',
    level: 'inline',
    start: src => src.indexOf('=='),
    tokenize(src, _tokens, lexer) {
      const match = new RegExp(`^==(?:\\{(${COLOR_ALT})\\})?(?=\\S)([\\s\\S]*?\\S)==`).exec(src)
      if (!match) return undefined
      return { type: 'highlight', raw: match[0], color: match[1] ?? 'yellow', tokens: lexer.inlineTokens(match[2]!) }
    }
  }
})

export const RecordsTextColor = Mark.create({
  name: 'textColor',

  addAttributes() {
    return {
      color: {
        default: 'red',
        parseHTML: el => toColor(el.getAttribute('data-color'), 'red'),
        renderHTML: (attrs) => {
          const color = toColor(attrs.color, 'red')!
          return { 'data-color': color, 'style': `color: ${RECORDS_TEXT_COLOR[color]}` }
        }
      }
    }
  },

  parseHTML() {
    return [{ tag: 'span[data-text-color]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes({ 'data-text-color': '' }, HTMLAttributes), 0]
  },

  addCommands() {
    return {
      setRecordsTextColor: color => ({ commands }) => commands.setMark(this.name, { color }),
      unsetRecordsTextColor: () => ({ commands }) => commands.unsetMark(this.name)
    }
  },

  // @tiptap/markdown before 3.32 calls this unbound, leaving this.name undefined, so the mark is named outright.
  parseMarkdown(token, helpers) {
    return helpers.applyMark('textColor', helpers.parseInline(token.tokens || []), { color: toColor(token.color, 'red') })
  },

  renderMarkdown(node, helpers) {
    const color = toColor(node.attrs?.color, 'red')
    return `{${color}}${helpers.renderChildren(node)}{/${color}}`
  },

  markdownTokenizer: {
    name: 'textColor',
    level: 'inline',
    start: (src) => {
      const match = new RegExp(`\\{(?:${COLOR_ALT})\\}`).exec(src)
      return match ? match.index : -1
    },
    tokenize(src, _tokens, lexer) {
      const match = new RegExp(`^\\{(${COLOR_ALT})\\}([\\s\\S]+?)\\{\\/\\1\\}`).exec(src)
      if (!match) return undefined
      return { type: 'textColor', raw: match[0], color: match[1], tokens: lexer.inlineTokens(match[2]!) }
    }
  }
})

export const RECORDS_COLOR_MARKS = [RecordsHighlight, RecordsTextColor]

/** Drops the color and highlight Markdown, keeping the text. */
export function recordsStripColorMarks(markdown: string): string {
  return markdown
    .replace(new RegExp(`==(?:\\{(?:${COLOR_ALT})\\})?(\\S(?:[\\s\\S]*?\\S)?)==`, 'g'), '$1')
    .replace(new RegExp(`\\{(${COLOR_ALT})\\}([\\s\\S]+?)\\{\\/\\1\\}`, 'g'), '$2')
}
