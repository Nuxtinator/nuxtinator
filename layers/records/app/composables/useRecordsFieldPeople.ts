// The people a user_select field names, resolved for display: each id's name
// and avatar from the user directory, and a link to a people record (contact)
// the caller can open. Shared by the field's editor and its read-only chips.
import type { MaybeRefOrGetter } from 'vue'
import { isRecordsPersonRef, recordsPersonRefId } from '#records'
import { recordsPeopleIds, type RecordsFieldSetting } from '../utils/field-kinds'
import type { RecordsUser } from './useRecordsUsers'

export interface RecordsFieldPerson extends RecordsUser {
  url: string | null
}

export function useRecordsFieldPeople(field: MaybeRefOrGetter<RecordsFieldSetting>, value: MaybeRefOrGetter<unknown>) {
  const { byId, ensureUserIds } = useRecordsUsers()
  const { types, ensureTypes } = useRecordsTypes()
  const recordsTypePath = useRecordsTypePath()

  const ids = computed(() => recordsPeopleIds(toValue(value)))

  // The people records' type (contacts) this field can name, as the caller sees it.
  const peopleType = computed(() => {
    const key = toValue(field).peopleType
    return key ? types.value.find(t => t.key === key && t.canRead) ?? null : null
  })

  watch(ids, list => ensureUserIds(list).catch(() => {}), { immediate: true })
  watch(() => toValue(field).peopleType, (key) => {
    if (key) ensureTypes().catch(() => {})
  }, { immediate: true })

  const people = computed<RecordsFieldPerson[]>(() =>
    ids.value.map((id) => {
      const person = byId.value.get(id) ?? { id, name: isRecordsPersonRef(id) ? 'Contact' : id, email: '', avatarUrl: null }
      const url = person.canOpen && peopleType.value ? recordsTypePath(peopleType.value.key, recordsPersonRefId(id)) : null
      return { ...person, url }
    })
  )

  return { ids, people, peopleType }
}
