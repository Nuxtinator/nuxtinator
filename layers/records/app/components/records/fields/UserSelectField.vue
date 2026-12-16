<script setup lang="ts">
// Inline user picker: async search over the org user directory. A single
// field commits a user id (or null); a multiple field commits the full id
// array (the server replaces the list). A multiple field shows its users as
// removable avatar chips followed by a "+" that opens the picker; a single
// field's chip is itself the picker's trigger. A field that can name people
// records (contacts) also searches them as you type, listed under their own
// heading, and offers to create one by the typed name when none matches.
import type { AvatarProps } from '@nuxt/ui'
import { isRecordsPersonRef, recordsPersonRef, recordsPersonRefId } from '#records'
import type { RecordsFieldSetting } from '../../../utils/field-kinds'
import type { RecordsUser } from '../../../composables/useRecordsUsers'

const props = defineProps<{
  field: RecordsFieldSetting
  modelValue: unknown
}>()

const emit = defineEmits<{
  commit: [value: string[] | string | null]
}>()

const { users, byId, ensureUsers, ensureUserIds, searchUsers, rememberPerson } = useRecordsUsers()
const { types, ensureTypes } = useRecordsTypes()
const toast = useToast()
const recordsTypePath = useRecordsTypePath()

const searchTerm = ref('')
const results = ref<RecordsUser[]>([])
const creating = ref(false)

// The people records' type (contacts) this field can name, as the caller sees it.
const peopleType = computed(() => {
  const key = props.field.peopleType
  return key ? types.value.find(t => t.key === key && t.canRead) ?? null : null
})

onMounted(async () => {
  try {
    await ensureUsers()
    results.value = users.value
  } catch {
    // An empty picker communicates the failure; commits validate server-side.
  }
  if (props.field.peopleType) ensureTypes().catch(() => {})
})

let timer: ReturnType<typeof setTimeout> | null = null
watch(searchTerm, (q) => {
  if (timer) clearTimeout(timer)
  timer = setTimeout(async () => {
    try {
      results.value = await searchUsers(q, { people: !!peopleType.value })
    } catch {
      // Keep the previous results on a failed search.
    }
  }, 250)
})
onBeforeUnmount(() => {
  if (timer) clearTimeout(timer)
})

const selectedIds = computed<string[]>(() => {
  if (Array.isArray(props.modelValue)) return props.modelValue.map(String)
  if (typeof props.modelValue === 'string' && props.modelValue !== '') return [props.modelValue]
  return []
})

watch(selectedIds, ids => ensureUserIds(ids).catch(() => {}), { immediate: true })

// The item that creates a people record from the search term.
const CREATE = '__create_person__'

interface UserItem {
  label: string
  value?: string
  avatar?: AvatarProps
  icon?: string
  type?: 'label' | 'separator'
}

type SingleUserItem = Omit<UserItem, 'value'> & { value?: string | null }

function toItem(u: RecordsUser): UserItem {
  return { label: u.name, value: u.id, avatar: recordsPersonAvatarProps(u.id, u) }
}

const createLabel = computed(() => {
  const q = searchTerm.value.trim()
  const type = peopleType.value
  if (!q || !type?.canCreate) return null
  const taken = results.value.some(r => r.kind === 'record' && r.name.trim().toLowerCase() === q.toLowerCase())
  return taken ? null : `Create ${type.labelSingular.toLowerCase()} "${q}"`
})

// Team members, then matching people records under their own heading and the
// create item, plus any current selections the search filtered out, so
// selected values always render with a label.
const items = computed<UserItem[]>(() => {
  const team = results.value.filter(r => r.kind !== 'record').map(toItem)
  const people = results.value.filter(r => r.kind === 'record').map(toItem)
  for (const id of selectedIds.value) {
    if (team.some(i => i.value === id) || people.some(i => i.value === id)) continue
    const u = byId.value.get(id)
    const item = u ? toItem(u) : { label: id, value: id }
    if (isRecordsPersonRef(id)) people.push(item)
    else team.push(item)
  }
  const out = [...team]
  if (people.length > 0 || createLabel.value) {
    out.push({ type: 'label', label: peopleType.value?.label ?? 'Contacts' })
    out.push(...people)
    if (createLabel.value) out.push({ label: createLabel.value, value: CREATE, icon: 'i-lucide-user-plus' })
  }
  return out
})

// Single optional fields get a leading "—" item that commits null.
const singleItems = computed<SingleUserItem[]>(() =>
  props.field.required ? items.value : [{ label: '—', value: null }, ...items.value]
)

const selectedUsers = computed(() =>
  selectedIds.value.map((id) => {
    const person = byId.value.get(id) ?? { id, name: isRecordsPersonRef(id) ? 'Contact' : id, email: '', avatarUrl: null }
    const url = person.canOpen && peopleType.value ? recordsTypePath(peopleType.value.key, recordsPersonRefId(id)) : null
    return { ...person, url }
  })
)

// Picked people records found by search are kept by id, so their chips stay
// named once the search moves on.
function rememberPicked(ids: string[]) {
  for (const id of ids) {
    if (!isRecordsPersonRef(id) || byId.value.has(id)) continue
    const hit = results.value.find(r => r.id === id)
    if (hit) rememberPerson(hit)
  }
}

async function createPerson(): Promise<string | null> {
  const type = peopleType.value
  const name = searchTerm.value.trim()
  if (!type || !name || creating.value) return null
  creating.value = true
  try {
    const res = await $fetch<{ id: string, name: string }>(`/api/records/entries/${type.key}`, {
      method: 'POST',
      body: { fields: { name } }
    })
    const id = recordsPersonRef(res.id)
    rememberPerson({ id, name: res.name, email: '', avatarUrl: null, kind: 'record', canOpen: true })
    searchTerm.value = ''
    return id
  } catch (err) {
    toast.add({ title: recordsErrorMessage(err, `Couldn't create the ${type.labelSingular.toLowerCase()}`), color: 'error' })
    return null
  } finally {
    creating.value = false
  }
}

async function onMultiple(value: Array<string | undefined>) {
  let next = value.filter((v): v is string => typeof v === 'string')
  if (next.includes(CREATE)) {
    const id = await createPerson()
    next = next.filter(v => v !== CREATE)
    if (id) next.push(id)
  }
  rememberPicked(next)
  emit('commit', next)
}

function remove(id: string) {
  emit('commit', selectedIds.value.filter(v => v !== id))
}

async function onSingle(value: string | null | undefined) {
  let next = typeof value === 'string' && value !== '' ? value : null
  if (next === CREATE) {
    next = await createPerson()
    if (!next) return
  }
  if (next === (selectedIds.value[0] ?? null)) return
  if (next) rememberPicked([next])
  emit('commit', next)
}
</script>

<template>
  <div
    v-if="field.multiple"
    class="flex flex-wrap items-center gap-1.5 min-h-8"
  >
    <UBadge
      v-for="user in selectedUsers"
      :key="user.id"
      color="neutral"
      variant="subtle"
    >
      <UAvatar
        v-bind="recordsPersonAvatarProps(user.id, user)"
        size="3xs"
      />
      <NuxtLink
        v-if="user.url"
        :to="user.url"
        class="hover:underline"
      >{{ user.name }}</NuxtLink>
      <template v-else>
        {{ user.name }}
      </template>
      <button
        type="button"
        :aria-label="`Remove ${user.name}`"
        class="-me-0.5 rounded-sm text-(--ui-text-dimmed) hover:text-(--ui-text)"
        @click="remove(user.id)"
      >
        <UIcon
          name="i-lucide-x"
          class="size-3.5 block"
        />
      </button>
    </UBadge>
    <USelectMenu
      v-model:search-term="searchTerm"
      :model-value="selectedIds"
      :items="items"
      multiple
      ignore-filter
      value-key="value"
      label-key="label"
      variant="ghost"
      size="sm"
      trailing-icon=""
      :content="{ align: 'start' }"
      :aria-label="`Add to ${field.label}`"
      :class="{ '-ms-2.5': selectedUsers.length === 0 }"
      :ui="{ base: selectedUsers.length === 0 ? undefined : 'p-1.5', content: 'w-64' }"
      @update:model-value="onMultiple"
    >
      <UIcon
        name="i-lucide-plus"
        class="size-4 text-(--ui-text-dimmed)"
      />
      <span
        v-if="selectedUsers.length === 0"
        class="text-(--ui-text-dimmed)"
      >Add person</span>
    </USelectMenu>
  </div>
  <div
    v-else
    class="flex items-center min-h-8"
  >
    <USelectMenu
      v-model:search-term="searchTerm"
      :model-value="selectedIds[0] ?? null"
      :items="singleItems"
      ignore-filter
      value-key="value"
      label-key="label"
      variant="ghost"
      size="sm"
      trailing-icon=""
      :content="{ align: 'start' }"
      :ui="{ content: 'w-64' }"
      :aria-label="field.label"
      class="-ms-2.5"
      @update:model-value="onSingle"
    >
      <span
        v-if="selectedUsers[0]"
        class="flex items-center gap-1.5 min-w-0"
      >
        <UAvatar
          v-bind="recordsPersonAvatarProps(selectedUsers[0].id, selectedUsers[0])"
          size="2xs"
        />
        <span class="truncate">{{ selectedUsers[0].name }}</span>
      </span>
      <span
        v-else
        class="flex items-center gap-1.5 text-(--ui-text-dimmed)"
      >
        <UIcon
          name="i-lucide-plus"
          class="size-4"
        />
        Add person
      </span>
    </USelectMenu>
  </div>
</template>
