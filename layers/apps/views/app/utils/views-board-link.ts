// A board's shareable link as one base62 token: the record, the view its
// trail starts from, how many records above the board the trail runs
// through, and the open tab's position. Uuids go in as their 16 bytes.
import { viewsIsViewId, viewsSubtasksViewId } from './views-types'

export interface ViewsBoardLink {
  recordId: string
  /** The view the trail starts from (?from=), else null. */
  from: string | null
  /** How many of the records above the board the trail runs through (?path=). */
  depth: number
  /** The open tab's position among the board's tabs, else null for the first. */
  tab: number | null
}

const ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const BASE = BigInt(62)
const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const TOKEN_RE = /^[0-9A-Za-z]{23,240}$/
const BUILTIN = 'builtin.'

// First byte: MARK keeps it nonzero so no leading byte is lost to the number.
const MARK = 0x80
const HAS_FROM = 0x01
const FROM_BOARD = 0x02 // builtin.subtasks.<uuid>: the uuid's bytes
const FROM_NAMED = 0x04 // any other built-in: its id after "builtin.", length first
const HAS_TAB = 0x08

function uuidBytes(uuid: string): number[] {
  const hex = uuid.replace(/-/g, '')
  return Array.from({ length: 16 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16))
}

function bytesUuid(bytes: number[]): string {
  const hex = bytes.map(b => b.toString(16).padStart(2, '0')).join('')
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`
}

/** The token for `link`. */
export function viewsBoardLinkToken(link: ViewsBoardLink): string {
  let flags = MARK
  const body = uuidBytes(link.recordId)
  if (link.from) {
    flags |= HAS_FROM
    const board = viewsSubtasksViewId('')
    if (UUID_RE.test(link.from)) {
      body.push(...uuidBytes(link.from))
    } else if (link.from.startsWith(board) && UUID_RE.test(link.from.slice(board.length))) {
      flags |= FROM_BOARD
      body.push(...uuidBytes(link.from.slice(board.length)))
    } else {
      flags |= FROM_NAMED
      const name = link.from.slice(BUILTIN.length)
      body.push(name.length, ...Array.from(name, c => c.charCodeAt(0)))
    }
    body.push(Math.min(link.depth, 255))
  }
  if (link.tab !== null) {
    flags |= HAS_TAB
    body.push(Math.min(link.tab, 255))
  }
  let n = BigInt(0)
  for (const b of [flags, ...body]) n = (n << BigInt(8)) | BigInt(b)
  let out = ''
  while (n > 0) {
    out = ALPHABET[Number(n % BASE)] + out
    n /= BASE
  }
  return out
}

/** The link `token` spells, else null. */
export function viewsParseBoardLink(token: unknown): ViewsBoardLink | null {
  if (typeof token !== 'string' || !TOKEN_RE.test(token)) return null
  let n = BigInt(0)
  for (const c of token) n = n * BASE + BigInt(ALPHABET.indexOf(c))
  let hex = n.toString(16)
  if (hex.length % 2) hex = `0${hex}`
  const bytes = Array.from({ length: hex.length / 2 }, (_, i) => parseInt(hex.slice(i * 2, i * 2 + 2), 16))
  const flags = bytes[0] ?? 0
  if (!(flags & MARK)) return null
  let at = 1
  const take = (count: number): number[] | null => {
    if (at + count > bytes.length) return null
    const out = bytes.slice(at, at + count)
    at += count
    return out
  }
  const record = take(16)
  if (!record) return null
  const link: ViewsBoardLink = { recordId: bytesUuid(record), from: null, depth: 0, tab: null }
  if (flags & HAS_FROM) {
    if (flags & FROM_NAMED) {
      const length = take(1)?.[0]
      const name = length === undefined ? null : take(length)
      if (!name) return null
      link.from = BUILTIN + String.fromCharCode(...name)
      if (!viewsIsViewId(link.from)) return null
    } else {
      const from = take(16)
      if (!from) return null
      link.from = flags & FROM_BOARD ? viewsSubtasksViewId(bytesUuid(from)) : bytesUuid(from)
    }
    const depth = take(1)
    if (!depth) return null
    link.depth = depth[0]!
  }
  if (flags & HAS_TAB) {
    const tab = take(1)
    if (!tab) return null
    link.tab = tab[0]!
  }
  return at === bytes.length ? link : null
}
