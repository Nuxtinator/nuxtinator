// People ("@") and record links ("#") in a rich text editor: the searches
// behind each one's menu, the toolbar and "/" handlers that type their
// character, and the card a click on a link or "#" chip shows
// (`<RecordsRichTextLinkCard>`). Shared by the rich text
// field and other editors that should behave the same way (meeting notes).
//
// In Markdown a chip is the editor's mention node: `[@ id="<user id>"
// label="Name"]` for a person, and the same with `char="#"` and an id of
// `<type key>/<record id>` for a record.
import type { Editor } from '@tiptap/vue-3'
import type { EditorCustomHandlers, EditorMentionMenuItem } from '@nuxt/ui'

/** A ProseMirror node as editor click handlers receive it. */
export interface RecordsChipNode {
  type: { name: string }
  attrs: Record<string, unknown>
}

const RECORD_PATH_RE = /^\/records\/([^/]+)\/([0-9a-f-]{36})$/i

/** What a click on a link or "#" chip in the text points at. */
export interface RecordsLinkTarget {
  /** The chip or link that was clicked; the card sits under it. */
  el: HTMLElement
  kind: 'record' | 'link'
  /** An in-app path, another path of this site, or the URL of another site. */
  href: string
  /** Whether `href` is a page of this app, opened by its router. */
  inApp: boolean
  label: string
  /** For a record: its type key, for the type's icon and name. */
  typeKey?: string
}

/** The path within this site that `href` names (a path, or a URL on this site), or null. */
export function recordsSitePath(href: string): string | null {
  if (href.startsWith('/') && !href.startsWith('//')) return href
  try {
    const url = new URL(href)
    return url.origin === window.location.origin ? url.pathname + url.search + url.hash : null
  } catch {
    return null
  }
}

/** Whether a link may be opened: a path or URL of this site, or an http(s) or mailto link. */
export function recordsOpenableHref(href: string): boolean {
  return !!recordsSitePath(href) || /^(https?:|mailto:)/i.test(href)
}

/** A chip's label sits inside `label="…"` in the stored Markdown. */
export const recordsChipLabel = (name: string) => name.replace(/["[\]]/g, '\'')

/** The record id a "#" chip points at, or null for anything else. */
export function recordsChipRecordId(node: RecordsChipNode): string | null {
  return node.type.name === 'mention' && node.attrs.mentionSuggestionChar === '#' && typeof node.attrs.id === 'string'
    ? node.attrs.id.split('/')[1] ?? null
    : null
}

export function useRecordsRichTextChips(opts: { readonly?: () => boolean } = {}) {
  const typePath = useRecordsTypePath()
  const { types, ensureTypes } = useRecordsTypes()
  const { searchUsers } = useRecordsUsers()
  const router = useRouter()

  /**
   * The in-app path for a link to a page of this app, with record paths sent to
   * their type's page; null for other sites and for paths the server serves.
   */
  function appPath(href: string): string | null {
    const path = recordsSitePath(href)
    if (!path) return null
    const record = RECORD_PATH_RE.exec(path)
    if (record) return typePath(record[1]!, record[2]!)
    return router.resolve(path).matched.length ? path : null
  }

  /** Opens a link: this app's pages in the app (a new tab with Cmd/Ctrl), others in a new tab. */
  function openHref(href: string, event: MouseEvent) {
    const internal = appPath(href)
    const newTab = event.metaKey || event.ctrlKey
    if (internal) {
      navigateTo(internal, newTab ? { open: { target: '_blank' } } : undefined)
    } else if (recordsOpenableHref(href)) {
      window.open(href, '_blank', 'noopener,noreferrer')
    }
  }

  // A click on a link or "#" chip shows the link card, as Google Docs does;
  // Cmd/Ctrl-click opens it in a new tab at once. It reads the clicked
  // element, so it works whether or not the text can be edited.
  const linkTarget = shallowRef<RecordsLinkTarget | null>(null)
  function onLinkClick(event: MouseEvent): boolean {
    const el = event.target as HTMLElement | null
    const chip = el?.closest<HTMLElement>('[data-type="mention"][data-mention-suggestion-char="#"]')
    const anchor = chip ? null : el?.closest<HTMLAnchorElement>('a[href]')
    if (!chip && !anchor) return false
    const [typeKey, id] = chip?.dataset.id?.split('/') ?? []
    if (chip && (!typeKey || !id)) return false
    event.preventDefault()
    const href = chip ? typePath(typeKey!, id!) : anchor!.getAttribute('href')!
    if (!chip && !recordsOpenableHref(href)) {
      linkTarget.value = null
    } else if (event.metaKey || event.ctrlKey) {
      linkTarget.value = null
      openHref(href, event)
    } else if (chip) {
      linkTarget.value = { el: chip, kind: 'record', href, inApp: true, label: chip.dataset.label || chip.textContent?.replace(/^#/, '') || '', typeKey }
    } else {
      const inApp = appPath(href)
      linkTarget.value = { el: anchor!, kind: 'link', href: inApp ?? recordsSitePath(href) ?? href, inApp: !!inApp, label: anchor!.textContent?.trim() || href }
    }
    return true
  }

  /** For `editorProps.handleDOMEvents`: a click shows the link card, typing closes it. */
  const linkEvents = {
    click: (_view: unknown, event: MouseEvent) => onLinkClick(event),
    keydown: () => {
      linkTarget.value = null
      return false
    }
  }

  /** For `editorProps.handleClickOn`: opens the record a "#" chip names. */
  function openChip(node: RecordsChipNode, event: MouseEvent): boolean {
    if (node.type.name !== 'mention' || node.attrs.mentionSuggestionChar !== '#' || typeof node.attrs.id !== 'string') return false
    event.preventDefault()
    const [typeKey, id] = node.attrs.id.split('/')
    if (typeKey && id) openHref(`/records/${typeKey}/${id}`, event)
    return true
  }

  // Runs `search` a moment after `term` settles; only the newest run fills `items`.
  function useChipSearch(search: (q: string) => Promise<EditorMentionMenuItem[]>) {
    const term = ref('')
    const items = shallowRef<EditorMentionMenuItem[]>([])
    let run = 0
    let timer: ReturnType<typeof setTimeout> | null = null
    async function load(q: string) {
      const mine = ++run
      const found = await search(q).catch(() => [])
      if (mine === run) items.value = found
    }
    watch(term, (q) => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(() => load(q.trim()), 200)
    })
    // The first list loads once the editor can be edited (meeting notes
    // learn that only after they connect).
    let started = false
    const start = () => {
      if (started || opts.readonly?.()) return
      started = true
      load('')
    }
    onMounted(start)
    if (opts.readonly) watch(opts.readonly, start)
    onBeforeUnmount(() => {
      if (timer) clearTimeout(timer)
    })
    return { term, items }
  }

  const recordSearch = useChipSearch(async (q) => {
    await ensureTypes().catch(() => {})
    const found = await Promise.all(types.value.slice(0, 8).map(async (type) => {
      try {
        const res = await $fetch<{ items: Array<{ id: string, name: string }> }>(`/api/records/entries/${type.key}/search`, {
          query: { q, limit: 5 }
        })
        return res.items.map(r => ({
          id: `${type.key}/${r.id}`,
          label: recordsChipLabel(r.name),
          icon: type.icon ?? 'i-lucide-folder',
          description: type.labelSingular
        }))
      } catch {
        return []
      }
    }))
    return found.flat()
  })

  const peopleSearch = useChipSearch(async q =>
    (await searchUsers(q)).slice(0, 8).map(user => ({
      id: user.id,
      label: recordsChipLabel(user.name),
      avatar: userAvatarProps({ id: user.id, name: user.name, image: user.avatarUrl })
    })))

  // The "@" and "#" buttons type the character that opens their search.
  const typeTrigger = (char: string) => ({
    canExecute: () => true,
    execute: (editor: Editor) => {
      const { $from } = editor.state.selection
      const before = $from.parent.textBetween(Math.max(0, $from.parentOffset - 1), $from.parentOffset)
      return editor.chain().focus().insertContent(before && before !== ' ' ? ` ${char}` : char)
    },
    isActive: () => false
  })
  const handlers: EditorCustomHandlers = {
    personMention: typeTrigger('@'),
    recordLink: typeTrigger('#')
  }

  return { openHref, openChip, linkTarget, linkEvents, recordSearch, peopleSearch, handlers }
}
