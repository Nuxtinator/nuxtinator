<script setup lang="ts">
import type { GroupsManagerUser } from '#core/app/components/GroupsManager.vue'

definePageMeta({
  layout: 'admin',
  middleware: ['auth', 'admin']
})

interface AdminOrg {
  id: string
  slug: string
  name: string
  suspended: boolean
  created_at: string
  member_count: number
  app_count: number
  complaint_count: number
}

const { data, pending, refresh } = await useFetch<{ orgs: AdminOrg[] }>(
  '/api/admin/orgs',
  { default: () => ({ orgs: [] }) }
)
const orgs = computed(() => data.value?.orgs ?? [])

const toast = useToast()
const deleteTarget = ref<AdminOrg | null>(null)
const deleteConfirm = ref('')
const deleting = ref(false)
const deleteModalOpen = computed({
  get: () => deleteTarget.value !== null,
  set: (open) => { if (!open) deleteTarget.value = null }
})

const groupsOrg = ref<AdminOrg | null>(null)
const groupsOpen = computed({
  get: () => groupsOrg.value !== null,
  set: (open) => { if (!open) groupsOrg.value = null }
})

// The org's members, filtered here: the host-admin member list isn't searchable.
const searchOrgMembers = async (q: string): Promise<GroupsManagerUser[]> => {
  if (!groupsOrg.value) return []
  const res = await $fetch<{ members: { user_id: string, display_name: string, email: string | null, avatar: string | null }[] }, string>(
    `/api/admin/orgs/${groupsOrg.value.id}/members`
  )
  const needle = q.toLowerCase()
  return res.members
    .filter(m => m.display_name?.toLowerCase().includes(needle) || m.email?.toLowerCase().includes(needle))
    .slice(0, 50)
    .map(m => ({ id: m.user_id, display_name: m.display_name, email: m.email, avatar: m.avatar }))
}

interface OrgMember {
  user_id: string
  display_name: string
  email: string | null
  avatar: string | null
  roles: string[]
}
interface AdminUserRow {
  id: string
  display_name: string
  email: string | null
  avatar: string | null
}
interface StaticRole {
  key: string
  name: string
}

const members = ref<OrgMember[]>([])
const membersLoading = ref(false)

const loadMembers = async () => {
  const org = groupsOrg.value
  if (!org) return
  membersLoading.value = true
  try {
    const res = await $fetch<{ members: OrgMember[] }>(`/api/admin/orgs/${org.id}/members`)
    if (groupsOrg.value?.id === org.id) members.value = res.members
  } finally {
    membersLoading.value = false
  }
}

watch(groupsOrg, (org) => {
  members.value = []
  if (org) loadMembers()
})

const { data: staticRolesData } = await useFetch<{ roles: StaticRole[] }>(
  '/api/admin/static-roles',
  { default: () => ({ roles: [] }) }
)
const staticRoles = computed(() => staticRolesData.value?.roles ?? [])

const addMemberOpen = ref(false)
const addMemberUserId = ref<string | undefined>(undefined)
const addMemberRole = ref<string | undefined>(undefined)
const addingMember = ref(false)
const userSearchTerm = ref('')
const userResults = ref<AdminUserRow[]>([])
const searchingUsers = ref(false)

const searchUsers = async (q: string) => {
  searchingUsers.value = true
  try {
    const res = await $fetch<{ rows: AdminUserRow[] }>('/api/admin/users', {
      query: { q, pageSize: 20, sort: 'display_name', dir: 'asc' }
    })
    userResults.value = res.rows
  } catch {
    // Keep the previous results on a failed search.
  } finally {
    searchingUsers.value = false
  }
}

let userSearchTimer: ReturnType<typeof setTimeout> | null = null
watch(userSearchTerm, (q) => {
  if (userSearchTimer) clearTimeout(userSearchTimer)
  userSearchTimer = setTimeout(() => searchUsers(q), 250)
})
onBeforeUnmount(() => {
  if (userSearchTimer) clearTimeout(userSearchTimer)
})

const userItems = computed(() => {
  const memberIds = new Set(members.value.map(m => m.user_id))
  return userResults.value
    .filter(u => !memberIds.has(u.id))
    .map(u => ({
      label: u.display_name || u.email || u.id,
      description: u.email ?? undefined,
      value: u.id,
      avatar: userAvatarProps({ id: u.id, name: u.display_name, email: u.email, image: u.avatar })
    }))
})

const openAddMember = () => {
  addMemberUserId.value = undefined
  addMemberRole.value = staticRoles.value.some(r => r.key === 'member') ? 'member' : staticRoles.value[0]?.key
  userSearchTerm.value = ''
  addMemberOpen.value = true
  searchUsers('')
}

const handleAddMember = async () => {
  const org = groupsOrg.value
  if (!org || !addMemberUserId.value || !addMemberRole.value) return
  addingMember.value = true
  try {
    await $fetch(`/api/admin/orgs/${org.id}/members`, {
      method: 'POST',
      body: { userId: addMemberUserId.value, roles: [addMemberRole.value] }
    })
    const added = userResults.value.find(u => u.id === addMemberUserId.value)
    toast.add({ title: 'Member added', description: added?.display_name || added?.email || undefined, color: 'success' })
    addMemberOpen.value = false
    await Promise.all([loadMembers(), refresh()])
  } catch (err: unknown) {
    toast.add({
      title: 'Add failed',
      description: (err as { data?: { statusMessage?: string }, message?: string } | null)?.data?.statusMessage || (err as { message?: string } | null)?.message || 'Failed to add member',
      color: 'error'
    })
  } finally {
    addingMember.value = false
  }
}

const confirmAction = useConfirm()
const savingMemberId = ref<string | null>(null)

// Static roles plus any role the member holds that isn't static (an org's custom role), so the select can show it.
const memberRoleItems = (m: OrgMember) => [
  ...staticRoles.value,
  ...m.roles.filter(r => !staticRoles.value.some(s => s.key === r)).map(r => ({ key: r, name: r }))
]

const handleSaveMemberRole = async (m: OrgMember, role: string) => {
  const org = groupsOrg.value
  if (!org || !role || role === m.roles[0]) return
  savingMemberId.value = m.user_id
  try {
    const res = await $fetch<{ user_id: string, roles: string[] }>(
      `/api/admin/orgs/${org.id}/members/${m.user_id}/roles`,
      { method: 'PATCH', body: { roles: [role] } }
    )
    members.value = members.value.map(x => x.user_id === m.user_id ? { ...x, roles: res.roles } : x)
    toast.add({ title: 'Role updated', description: m.display_name || m.email || undefined, color: 'success' })
  } catch (err: unknown) {
    toast.add({
      title: 'Update failed',
      description: (err as { data?: { statusMessage?: string }, message?: string } | null)?.data?.statusMessage || (err as { message?: string } | null)?.message || 'Failed to update role',
      color: 'error'
    })
  } finally {
    savingMemberId.value = null
  }
}

const handleRemoveMember = async (m: OrgMember) => {
  const org = groupsOrg.value
  if (!org) return
  if (!await confirmAction({
    title: 'Remove from org?',
    description: `Remove ${m.display_name || m.email || 'this user'} from ${org.name}?`,
    confirmLabel: 'Remove'
  })) return
  try {
    await $fetch(`/api/admin/orgs/${org.id}/members/${m.user_id}`, { method: 'DELETE' })
    toast.add({ title: 'Removed from org', description: m.display_name || m.email || undefined, color: 'success' })
    await Promise.all([loadMembers(), refresh()])
  } catch (err: unknown) {
    toast.add({
      title: 'Remove failed',
      description: (err as { data?: { statusMessage?: string }, message?: string } | null)?.data?.statusMessage || (err as { message?: string } | null)?.message || 'Failed to remove member',
      color: 'error'
    })
  }
}

const memberMenuItems = (m: OrgMember) => [[
  { label: 'Remove from org', icon: 'i-lucide-user-minus', color: 'error' as const, onSelect: () => handleRemoveMember(m) }
]]

const openDelete = (o: AdminOrg) => {
  deleteTarget.value = o
  deleteConfirm.value = ''
}

const handleDelete = async () => {
  const org = deleteTarget.value
  if (!org || deleteConfirm.value !== org.slug) return
  deleting.value = true
  try {
    await $fetch(`/api/admin/orgs/${org.id}`, { method: 'DELETE', body: { confirm: org.slug } })
    toast.add({ title: 'Organization deleted', description: org.name, color: 'success' })
    deleteTarget.value = null
    await refresh()
  } catch (err: unknown) {
    toast.add({
      title: 'Delete failed',
      description: (err as { data?: { statusMessage?: string }, message?: string } | null)?.data?.statusMessage || (err as { message?: string } | null)?.message || 'Failed to delete organization',
      color: 'error'
    })
  } finally {
    deleting.value = false
  }
}

useHead({ title: 'Organizations' })
</script>

<template>
  <div class="space-y-4">
    <header class="flex items-center justify-between gap-3">
      <div>
        <h1 class="text-2xl font-bold">
          Organizations
        </h1>
        <p class="text-sm text-(--ui-text-muted)">
          Every org in this deployment.
        </p>
      </div>
      <UButton
        to="/orgs/new"
        icon="i-lucide-plus"
      >
        Create org
      </UButton>
    </header>

    <div
      v-if="pending && orgs.length === 0"
      class="text-sm text-(--ui-text-muted)"
    >
      Loading...
    </div>

    <ul
      v-else
      class="divide-y divide-(--ui-border) border border-(--ui-border) rounded-md"
    >
      <li
        v-for="o in orgs"
        :key="o.id"
        class="flex items-center justify-between gap-3 p-4"
      >
        <div class="min-w-0">
          <NuxtLink
            :to="`/@${o.slug}/dashboard`"
            class="font-medium hover:underline"
          >
            {{ o.name }}
          </NuxtLink>
          <div class="text-xs text-(--ui-text-muted)">
            /@{{ o.slug }} · {{ o.member_count }} member{{ o.member_count === 1 ? '' : 's' }} · {{ o.app_count }} app{{ o.app_count === 1 ? '' : 's' }}
          </div>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <UBadge
            v-if="o.complaint_count"
            color="warning"
            variant="subtle"
            leading-icon="i-lucide-mail-warning"
            :title="`Spam complaints about mail sent for ${o.name} in the last 30 days`"
          >
            {{ o.complaint_count }} complaint{{ o.complaint_count === 1 ? '' : 's' }}
          </UBadge>
          <UBadge
            v-if="o.suspended"
            color="error"
            variant="subtle"
          >
            Suspended
          </UBadge>
          <UButton
            icon="i-lucide-users-round"
            variant="ghost"
            color="neutral"
            size="sm"
            :aria-label="`${o.name} members and groups`"
            @click="groupsOrg = o"
          />
          <UButton
            :to="`/@${o.slug}/settings`"
            icon="i-lucide-settings"
            variant="ghost"
            color="neutral"
            size="sm"
            :aria-label="`${o.name} settings`"
          />
          <UButton
            icon="i-lucide-trash-2"
            color="error"
            variant="ghost"
            size="sm"
            :aria-label="`Delete ${o.name}`"
            @click="openDelete(o)"
          />
        </div>
      </li>
    </ul>

    <USlideover
      v-model:open="groupsOpen"
      :title="groupsOrg?.name ?? ''"
      :ui="{ content: 'max-w-2xl' }"
    >
      <template #body>
        <div
          v-if="groupsOrg"
          class="space-y-6"
        >
          <section class="space-y-3">
            <div class="flex items-center justify-between gap-2">
              <h3 class="font-semibold">
                Members
              </h3>
              <UButton
                icon="i-lucide-plus"
                @click="openAddMember"
              >
                Add member
              </UButton>
            </div>
            <div
              v-if="membersLoading && members.length === 0"
              class="text-sm text-(--ui-text-muted)"
            >
              Loading...
            </div>
            <ul
              v-else
              class="divide-y divide-(--ui-border) border border-(--ui-border) rounded-md"
            >
              <li
                v-for="m in members"
                :key="m.user_id"
                class="px-3 py-2"
              >
                <div class="flex items-center gap-3">
                  <UAvatar
                    v-bind="userAvatarProps({ id: m.user_id, name: m.display_name, email: m.email, image: m.avatar })"
                    size="sm"
                  />
                  <div class="min-w-0 flex-1">
                    <div class="text-sm font-medium truncate">
                      {{ m.display_name || m.email }}
                    </div>
                    <div
                      v-if="m.email && m.display_name"
                      class="text-xs text-(--ui-text-muted) truncate"
                    >
                      {{ m.email }}
                    </div>
                  </div>
                  <USelect
                    :model-value="m.roles[0]"
                    :items="memberRoleItems(m)"
                    value-key="key"
                    label-key="name"
                    size="sm"
                    class="w-36"
                    :content="{ align: 'end' }"
                    :ui="{ content: 'min-w-72' }"
                    :loading="savingMemberId === m.user_id"
                    :disabled="savingMemberId === m.user_id"
                    :aria-label="`${m.display_name || m.email} role`"
                    @update:model-value="handleSaveMemberRole(m, $event as string)"
                  />
                  <UDropdownMenu :items="memberMenuItems(m)">
                    <UButton
                      icon="i-lucide-ellipsis"
                      variant="ghost"
                      color="neutral"
                      size="sm"
                      :aria-label="`${m.display_name || m.email} actions`"
                    />
                  </UDropdownMenu>
                </div>
              </li>
            </ul>
          </section>

          <USeparator />

          <GroupsManager
            :api-base="`/api/admin/orgs/${groupsOrg.id}/groups`"
            :search-users="searchOrgMembers"
            mode-editable
          >
            <template #header>
              <h3 class="font-semibold">
                Groups
              </h3>
            </template>
          </GroupsManager>
        </div>
      </template>
    </USlideover>

    <UModal
      v-model:open="addMemberOpen"
      :title="groupsOrg ? `Add member to ${groupsOrg.name}` : 'Add member'"
    >
      <template #body>
        <form
          id="add-org-member-form"
          class="space-y-5"
          @submit.prevent="handleAddMember"
        >
          <UFormField label="User">
            <USelectMenu
              v-model="addMemberUserId"
              v-model:search-term="userSearchTerm"
              :items="userItems"
              ignore-filter
              :loading="searchingUsers"
              value-key="value"
              label-key="label"
              :search-input="{ placeholder: 'Search by name or email...' }"
              placeholder="Pick a user..."
              class="w-full"
              :disabled="addingMember"
            >
              <template #empty>
                {{ userResults.length ? 'Already a member' : 'No users found' }}
              </template>
            </USelectMenu>
          </UFormField>
          <UFormField label="Role">
            <USelectMenu
              v-model="addMemberRole"
              :items="staticRoles"
              value-key="key"
              label-key="name"
              placeholder="Pick a role..."
              class="w-full"
              :disabled="addingMember"
            />
          </UFormField>
        </form>
      </template>
      <template #footer>
        <div class="flex gap-2 justify-end w-full">
          <UButton
            variant="ghost"
            color="neutral"
            @click="addMemberOpen = false"
          >
            Cancel
          </UButton>
          <UButton
            type="submit"
            form="add-org-member-form"
            icon="i-lucide-plus"
            :loading="addingMember"
            :disabled="!addMemberUserId || !addMemberRole"
          >
            Add
          </UButton>
        </div>
      </template>
    </UModal>

    <UModal v-model:open="deleteModalOpen">
      <template #content>
        <form
          v-if="deleteTarget"
          class="p-6 space-y-4"
          @submit.prevent="handleDelete"
        >
          <h2 class="text-lg font-semibold">
            Delete {{ deleteTarget.name }}?
          </h2>
          <p class="text-sm">
            This is permanent. Every membership, role, app setting and record in
            this organization is deleted with it.
          </p>
          <UFormField :label="`Type ${deleteTarget.slug} to confirm`">
            <UInput
              v-model="deleteConfirm"
              autofocus
              autocomplete="off"
              :disabled="deleting"
            />
          </UFormField>
          <div class="flex gap-2 justify-end">
            <UButton
              variant="ghost"
              @click="deleteTarget = null"
            >
              Cancel
            </UButton>
            <UButton
              type="submit"
              color="error"
              :loading="deleting"
              :disabled="deleteConfirm !== deleteTarget.slug"
            >
              Delete
            </UButton>
          </div>
        </form>
      </template>
    </UModal>
  </div>
</template>
