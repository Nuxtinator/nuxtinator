// Self-service people fields: anyone who can see a record adds or removes
// themselves, without edit access.
import type { RecordsFieldSetting } from './definition-settings'

// A list op on a people field that adds or removes only `userId`.
export function isRecordsSelfOp(raw: unknown, userId: string): boolean {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return false
  const { values, ...rest } = raw as Record<string, unknown>
  if (Object.keys(rest).length > 0 || !Array.isArray(values) || values.length === 0) return false
  return values.every(item => typeof item === 'object' && item !== null
    && (item as Record<string, unknown>).value === userId
    && Object.keys(item).every(k => k === 'value' || k === 'delete'))
}

// A patch whose every field is a shown self-service field and only adds or removes the caller.
export function isRecordsSelfPatch(defs: RecordsFieldSetting[], fields: Record<string, unknown>, userId: string): boolean {
  const keys = Object.keys(fields)
  return keys.length > 0 && keys.every((key) => {
    const def = defs.find(d => d.key === key)
    return !!def?.selfService && !def.hidden && !def.orphan && isRecordsSelfOp(fields[key], userId)
  })
}
