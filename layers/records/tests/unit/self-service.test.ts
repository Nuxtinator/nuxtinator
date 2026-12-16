import { describe, it, expect } from 'vitest'
import { isRecordsSelfOp, isRecordsSelfPatch } from '../../server/utils/self-service'
import type { RecordsFieldSetting } from '../../server/utils/definition-settings'

const ME = '00000000-0000-4000-8000-000000000001'
const OTHER = '00000000-0000-4000-8000-000000000002'

describe('isRecordsSelfOp', () => {
  it('accepts adding or removing only the caller', () => {
    expect(isRecordsSelfOp({ values: [{ value: ME }] }, ME)).toBe(true)
    expect(isRecordsSelfOp({ values: [{ value: ME, delete: true }] }, ME)).toBe(true)
  })

  it('refuses other people, replacing the list and extra keys', () => {
    expect(isRecordsSelfOp({ values: [{ value: OTHER }] }, ME)).toBe(false)
    expect(isRecordsSelfOp({ values: [{ value: ME }, { value: OTHER }] }, ME)).toBe(false)
    expect(isRecordsSelfOp({ values: [] }, ME)).toBe(false)
    expect(isRecordsSelfOp([ME], ME)).toBe(false)
    expect(isRecordsSelfOp(ME, ME)).toBe(false)
    expect(isRecordsSelfOp(null, ME)).toBe(false)
    expect(isRecordsSelfOp({ values: [{ value: ME }], force_values: true }, ME)).toBe(false)
    expect(isRecordsSelfOp({ values: [{ value: ME, primary: true }] }, ME)).toBe(false)
  })
})

describe('isRecordsSelfPatch', () => {
  const defs = [
    { key: 'volunteers', selfService: true },
    { key: 'retired', selfService: true, hidden: true },
    { key: 'helpers' }
  ] as RecordsFieldSetting[]

  it('needs every field to be self-service', () => {
    expect(isRecordsSelfPatch(defs, { volunteers: { values: [{ value: ME }] } }, ME)).toBe(true)
    expect(isRecordsSelfPatch(defs, { helpers: { values: [{ value: ME }] } }, ME)).toBe(false)
    expect(isRecordsSelfPatch(defs, { volunteers: { values: [{ value: ME }] }, name: 'x' }, ME)).toBe(false)
    expect(isRecordsSelfPatch(defs, {}, ME)).toBe(false)
    expect(isRecordsSelfPatch(defs, { retired: { values: [{ value: ME }] } }, ME)).toBe(false)
  })
})
