import { describe, it, expect } from 'vitest'
import { threeWayMerge, hasConflictMarkers, CONFLICT_MARKERS } from '../../server/utils/three-way-merge'

const base = ['# Style', '', 'Status words: done, doing.', '', 'Gate: ask first.', '', 'Tone: warm.'].join('\n')

describe('threeWayMerge', () => {
  it('takes the suggestion as is when the section has not changed', () => {
    expect(threeWayMerge(base, base, 'New.')).toEqual({ content: 'New.', conflicts: 0 })
  })

  it('combines edits to different paragraphs', () => {
    const current = base.replace('Status words: done, doing.', 'Status words: shipped, building.')
    const suggestion = base.replace('# Style', '# Style\n\nSee the design guide.')
    const merged = threeWayMerge(base, current, suggestion)
    expect(merged.conflicts).toBe(0)
    expect(merged.content).toBe(
      ['# Style', '', 'See the design guide.', '', 'Status words: shipped, building.', '', 'Gate: ask first.', '', 'Tone: warm.'].join('\n')
    )
  })

  it('accepts the same change made on both sides', () => {
    const both = base.replace('Tone: warm.', 'Tone: plain.')
    expect(threeWayMerge(base, both, both)).toEqual({ content: both, conflicts: 0 })
    const current = both.replace('# Style', '# Voice')
    expect(threeWayMerge(base, current, both)).toEqual({ content: current, conflicts: 0 })
  })

  it('keeps deletions from either side', () => {
    const current = base.replace('Gate: ask first.\n\n', '')
    const suggestion = base.replace('# Style', '# Voice')
    expect(threeWayMerge(base, current, suggestion)).toEqual({
      content: ['# Voice', '', 'Status words: done, doing.', '', 'Tone: warm.'].join('\n'),
      conflicts: 0
    })
  })

  it('marks lines both sides changed differently as a conflict', () => {
    const current = base.replace('Gate: ask first.', 'Gate: check with JD.')
    const suggestion = base.replace('Gate: ask first.', 'Gate: none.').replace('Tone: warm.', 'Tone: plain.')
    const merged = threeWayMerge(base, current, suggestion)
    expect(merged.conflicts).toBe(1)
    expect(merged.content).toBe([
      '# Style', '', 'Status words: done, doing.', '',
      CONFLICT_MARKERS.current, 'Gate: check with JD.', CONFLICT_MARKERS.divider, 'Gate: none.', CONFLICT_MARKERS.suggestion,
      '', 'Tone: plain.'
    ].join('\n'))
    expect(hasConflictMarkers(merged.content)).toBe(true)
  })

  it('treats two different insertions at the same place as a conflict', () => {
    const current = base + '\n\nA.'
    const suggestion = base + '\n\nB.'
    expect(threeWayMerge(base, current, suggestion).conflicts).toBe(1)
  })
})

describe('hasConflictMarkers', () => {
  it('ignores a markdown rule or setext underline', () => {
    expect(hasConflictMarkers('Title\n=======\n\n---')).toBe(false)
    expect(hasConflictMarkers('a <<<<<<< b')).toBe(false)
  })
})
