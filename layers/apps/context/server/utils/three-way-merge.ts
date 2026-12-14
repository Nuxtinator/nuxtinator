// Line-based three-way merge (diff3). Lines changed on only one side since
// `base` are taken from that side; lines both sides changed differently are a
// conflict, written between markers so a reviewer can resolve them by hand.

import { diffArrays } from 'diff'

export const CONFLICT_MARKERS = {
  current: '<<<<<<< current section',
  divider: '=======',
  suggestion: '>>>>>>> suggestion'
} as const

const MARKER_LINE = /^(<{7}|>{7})( |$)/m

export function hasConflictMarkers(text: string): boolean {
  return MARKER_LINE.test(text)
}

interface Hunk {
  side: 0 | 1
  oStart: number
  oLen: number
  sStart: number
  sLen: number
}

function hunks(base: string[], other: string[], side: 0 | 1): Hunk[] {
  const out: Hunk[] = []
  let oi = 0
  let si = 0
  let cur: Hunk | null = null
  for (const c of diffArrays(base, other)) {
    const n = c.count ?? c.value.length
    if (!c.added && !c.removed) {
      if (cur) out.push(cur)
      cur = null
      oi += n
      si += n
      continue
    }
    cur ??= { side, oStart: oi, oLen: 0, sStart: si, sLen: 0 }
    if (c.removed) {
      cur.oLen += n
      oi += n
    } else {
      cur.sLen += n
      si += n
    }
  }
  if (cur) out.push(cur)
  return out
}

// One side's lines over base[start, end), given that side's hunks in the region.
function sideLines(base: string[], lines: string[], group: Hunk[], start: number, end: number): string[] {
  const out: string[] = []
  let pos = start
  for (const h of group) {
    out.push(...base.slice(pos, h.oStart), ...lines.slice(h.sStart, h.sStart + h.sLen))
    pos = h.oStart + h.oLen
  }
  out.push(...base.slice(pos, end))
  return out
}

function sameLines(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((l, i) => l === b[i])
}

// Merges `suggestion` into `current`, both edited from `base`. Hunks over
// the same base lines are one region. Lines added next to the other side's
// change go before or after it; two different additions at one place conflict.
export function threeWayMerge(base: string, current: string, suggestion: string): { content: string, conflicts: number } {
  if (current === base) return { content: suggestion, conflicts: 0 }
  if (suggestion === base || suggestion === current) return { content: current, conflicts: 0 }

  const o = base.split('\n')
  const sides = [current.split('\n'), suggestion.split('\n')] as const
  const all = [...hunks(o, sides[0], 0), ...hunks(o, sides[1], 1)]
    .sort((x, y) => x.oStart - y.oStart || x.oLen - y.oLen)

  const out: string[] = []
  let conflicts = 0
  let pos = 0
  let i = 0
  while (i < all.length) {
    const group = [all[i]!]
    const start = all[i]!.oStart
    let end = start + all[i]!.oLen
    i++
    const joins = (h: Hunk) => h.oStart < end || (h.oStart === end && h.oLen === 0 && start === end)
    while (i < all.length && joins(all[i]!)) {
      end = Math.max(end, all[i]!.oStart + all[i]!.oLen)
      group.push(all[i]!)
      i++
    }

    out.push(...o.slice(pos, start))
    const mine = group.filter(h => h.side === 0)
    const theirs = group.filter(h => h.side === 1)
    const a = sideLines(o, sides[0], mine, start, end)
    const b = sideLines(o, sides[1], theirs, start, end)
    if (theirs.length === 0 || sameLines(a, b)) {
      out.push(...a)
    } else if (mine.length === 0) {
      out.push(...b)
    } else {
      conflicts++
      out.push(CONFLICT_MARKERS.current, ...a, CONFLICT_MARKERS.divider, ...b, CONFLICT_MARKERS.suggestion)
    }
    pos = end
  }
  out.push(...o.slice(pos))
  return { content: out.join('\n'), conflicts }
}
