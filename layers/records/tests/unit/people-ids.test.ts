// Pure unit tests over reading a people field's value as ids — no DB, no server.
import { describe, it, expect } from 'vitest'
import { recordsPeopleIds } from '../../app/utils/field-kinds'

describe('recordsPeopleIds', () => {
  it('reads a multiple field as its ids, contacts included', () => {
    expect(recordsPeopleIds(['u1', 'record:r1'])).toEqual(['u1', 'record:r1'])
  })

  it('reads a single field as one id', () => {
    expect(recordsPeopleIds('u1')).toEqual(['u1'])
  })

  it('reads nothing set as no ids', () => {
    for (const value of [null, undefined, '', [], 42, { id: 'u1' }]) {
      expect(recordsPeopleIds(value)).toEqual([])
    }
  })
})
