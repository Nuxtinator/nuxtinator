<script setup lang="ts">
import { createReusableTemplate } from '@vueuse/core'
import type { AppCategoryInfo, AppLayout } from '../../utils/app-layout'

definePageMeta({
  layout: 'admin',
  middleware: ['auth', 'admin']
})

type AppStatus = 'disabled' | 'available' | 'default' | 'host_controlled' | 'admins'

interface AdminApp {
  id: string
  title: string
  description?: string
  icon?: string
  status: AppStatus
  scope: 'org' | 'user'
  installed: boolean
  launcher: boolean
  order?: number
  category?: string
  created_at: string
  updated_at: string
}

const toast = useToast()
const confirmAction = useConfirm()

// Multi-tenant exposes three availability tiers per org; single-tenant has no
// orgs, so an app is simply on or off for this instance.
const tenancyEnabled = computed(() => useRuntimeConfig().public.tenancy === true)

const { data, pending, refresh } = await useFetch<{ apps: AdminApp[], categories?: AppCategoryInfo[], layout?: AppLayout }>(
  '/api/admin/apps',
  { default: () => ({ apps: [] }) }
)
const apps = computed(() => data.value?.apps ?? [])

// Single mode: the instance's rail apps are arranged under categories here, with
// the rest listed after. With tenancy loaded each org arranges its own.
const arranging = !tenancyEnabled.value && useAppConfig().rail?.categories !== false
const inRail = (app: AdminApp) => app.installed && app.scope === 'org' && app.launcher
const railApps = computed(() => arranging ? apps.value.filter(inRail) : [])
const otherApps = computed(() => arranging ? apps.value.filter(a => !inRail(a)) : apps.value)
const { refresh: refreshRailApps } = await useApps()
const arrangement = useAppArrangement({
  apps: railApps,
  categories: () => data.value?.categories ?? [],
  layout: () => data.value?.layout,
  endpoint: '/api/admin/app-layout',
  onSaved: () => Promise.all([refresh(), refreshRailApps()])
})
const { customized, saving } = arrangement

const onResetOrder = async () => {
  if (!await confirmAction({
    title: 'Reset the app order?',
    description: 'Apps go back to their own categories and order, and the categories added here are removed.',
    confirmLabel: 'Reset'
  })) return
  arrangement.reset()
}

const [DefineRow, ReuseRow] = createReusableTemplate<{ app: AdminApp }>()

const STATUS_OPTIONS: { value: AppStatus, label: string, description: string, color: 'success' | 'neutral' | 'warning' | 'error', icon: string }[] = [
  { value: 'default', label: 'Enabled for all', description: 'On for every org; an org admin can turn it off.', color: 'success', icon: 'i-lucide-circle-check' },
  { value: 'available', label: 'Available to all', description: 'Off until an org admin turns it on.', color: 'neutral', icon: 'i-lucide-circle-dashed' },
  { value: 'host_controlled', label: 'Host controlled', description: 'Off for every org until a host admin turns it on per org; org admins can\'t change it.', color: 'warning', icon: 'i-lucide-lock' },
  { value: 'disabled', label: 'Disabled', description: 'Hidden from every org.', color: 'error', icon: 'i-lucide-circle-x' }
]
const statusMeta = (s: AppStatus) => STATUS_OPTIONS.find(o => o.value === s) ?? STATUS_OPTIONS[1]!

// Personal apps are turned on per user, the same way in both modes.
// 'available' reads as invite-only, like 'host_controlled'.
const PERSONAL_STATUS_OPTIONS: typeof STATUS_OPTIONS = [
  { value: 'default', label: 'Everyone', description: 'On for every signed-in user.', color: 'success', icon: 'i-lucide-circle-check' },
  { value: 'host_controlled', label: 'Groups and users', description: 'On only for members of the groups you pick and for users you turn it on for.', color: 'warning', icon: 'i-lucide-lock' },
  { value: 'admins', label: 'Admins only', description: 'On only for host admins.', color: 'warning', icon: 'i-lucide-shield' },
  { value: 'disabled', label: 'Disabled', description: 'Hidden from everyone.', color: 'error', icon: 'i-lucide-circle-x' }
]
const personalStatusValue = (s: AppStatus): AppStatus => s === 'available' ? 'host_controlled' : s
const personalStatusMeta = (s: AppStatus) => PERSONAL_STATUS_OPTIONS.find(o => o.value === personalStatusValue(s)) ?? PERSONAL_STATUS_OPTIONS[1]!

const onSetStatus = async (app: AdminApp, status: AppStatus) => {
  if (status === app.status) return
  try {
    await $fetch(`/api/admin/apps/${app.id}`, {
      method: 'PATCH',
      body: { status }
    })
    toast.add({ title: `Status updated to ${status}`, color: 'success' })
    await refresh()
  } catch (err: unknown) {
    toast.add({
      title: 'Update failed',
      description: (err as { data?: { statusMessage?: string } } | null)?.data?.statusMessage,
      color: 'error'
    })
  }
}

interface AppOrg {
  id: string
  slug: string
  name: string
  enabled: boolean
  source: 'auto' | 'org_admin' | 'host' | null
  /** Apps on for the org that keep this one on (tenancy). */
  requiredBy?: string[]
}

const orgsApp = ref<AdminApp | null>(null)
const orgsOpen = computed({
  get: () => orgsApp.value !== null,
  set: (v: boolean) => { if (!v) orgsApp.value = null }
})
const appOrgs = ref<AppOrg[]>([])
const appOrgsLoading = ref(false)
const togglingOrgId = ref<string | null>(null)

const loadAppOrgs = async () => {
  if (!orgsApp.value) return
  appOrgsLoading.value = true
  try {
    const res = await $fetch<{ orgs: AppOrg[] }>(`/api/admin/apps/${orgsApp.value.id}/orgs`)
    appOrgs.value = res.orgs
  } finally {
    appOrgsLoading.value = false
  }
}

const openOrgs = async (app: AdminApp) => {
  orgsApp.value = app
  appOrgs.value = []
  await loadAppOrgs()
}

const onToggleOrg = async (org: AppOrg, enabled: boolean) => {
  if (!orgsApp.value) return
  togglingOrgId.value = org.id
  try {
    await $fetch(`/api/admin/orgs/${org.id}/apps/${orgsApp.value.id}/${enabled ? 'enable' : 'disable'}`, { method: 'POST' })
    await loadAppOrgs()
  } catch (err: unknown) {
    toast.add({
      title: 'Update failed',
      description: (err as { data?: { statusMessage?: string } } | null)?.data?.statusMessage,
      color: 'error'
    })
  } finally {
    togglingOrgId.value = null
  }
}

interface AppUser {
  id: string
  display_name: string
  email: string
  granted: boolean
  viaGroup: boolean
  enabled: boolean
}

interface AppGroup {
  id: string
  name: string
  icon: string | null
  image: string | null
  member_count: number
  archived: boolean
  selected: boolean
}

// Personal apps are turned on per user: the slideover lists users (those with
// the app first) and flips their grant.
const usersApp = ref<AdminApp | null>(null)
const usersOpen = computed({
  get: () => usersApp.value !== null,
  set: (v: boolean) => { if (!v) usersApp.value = null }
})
const appUsers = ref<AppUser[]>([])
const appUsersTotal = ref(0)
const appUsersStatus = ref<AppStatus | null>(null)
const appUsersLoading = ref(false)
const usersSearch = ref('')
const togglingUserId = ref<string | null>(null)

const appGroups = ref<AppGroup[]>([])
const savingGroups = ref(false)

const loadAppUsers = async () => {
  if (!usersApp.value) return
  appUsersLoading.value = true
  try {
    const res = await $fetch<{ users: AppUser[], total: number, status: AppStatus }>(`/api/admin/apps/${usersApp.value.id}/users`, {
      query: { q: usersSearch.value.trim() || undefined }
    })
    appUsers.value = res.users
    appUsersTotal.value = res.total
    appUsersStatus.value = res.status
  } finally {
    appUsersLoading.value = false
  }
}

const loadAppGroups = async () => {
  if (!usersApp.value) return
  const res = await $fetch<{ groups: AppGroup[] }>(`/api/admin/apps/${usersApp.value.id}/groups`)
  appGroups.value = res.groups
}

const openUsers = async (app: AdminApp) => {
  usersApp.value = app
  usersSearch.value = ''
  appUsers.value = []
  appGroups.value = []
  await Promise.all([loadAppUsers(), loadAppGroups()])
}

const onToggleGroup = async (group: AppGroup, selected: boolean) => {
  if (!usersApp.value) return
  const groupIds = appGroups.value
    .filter(g => g.id === group.id ? selected : g.selected)
    .map(g => g.id)
  savingGroups.value = true
  try {
    await $fetch(`/api/admin/apps/${usersApp.value.id}/groups`, { method: 'PUT', body: { groupIds } })
    await Promise.all([loadAppGroups(), loadAppUsers()])
  } catch (err: unknown) {
    toast.add({
      title: 'Update failed',
      description: (err as { data?: { statusMessage?: string } } | null)?.data?.statusMessage,
      color: 'error'
    })
  } finally {
    savingGroups.value = false
  }
}

// Whether the per-user switches and group choices take effect at the app's
// current status.
const appUsersPickable = computed(() => appUsersStatus.value === 'host_controlled' || appUsersStatus.value === 'available')

let usersSearchTimer: ReturnType<typeof setTimeout> | null = null
watch(usersSearch, () => {
  if (usersSearchTimer) clearTimeout(usersSearchTimer)
  usersSearchTimer = setTimeout(() => {
    void loadAppUsers()
  }, 250)
})

const onToggleUser = async (user: AppUser, granted: boolean) => {
  if (!usersApp.value) return
  togglingUserId.value = user.id
  try {
    await $fetch(`/api/admin/users/${user.id}/apps/${usersApp.value.id}`, { method: 'PUT', body: { granted } })
    await loadAppUsers()
  } catch (err: unknown) {
    toast.add({
      title: 'Update failed',
      description: (err as { data?: { statusMessage?: string } } | null)?.data?.statusMessage,
      color: 'error'
    })
  } finally {
    togglingUserId.value = null
  }
}

const removeApp = ref<AdminApp | null>(null)

// Single mode: the host groups an org app is limited to (the team gate).
const teamsApp = ref<AdminApp | null>(null)
const teamsOpen = computed({
  get: () => teamsApp.value !== null,
  set: (v: boolean) => { if (!v) teamsApp.value = null }
})
const removeOpen = computed({
  get: () => removeApp.value !== null,
  set: (v: boolean) => { if (!v) removeApp.value = null }
})
const removing = ref(false)

const onRemove = async () => {
  if (!removeApp.value) return
  removing.value = true
  try {
    await $fetch(`/api/admin/apps/${removeApp.value.id}`, { method: 'DELETE' })
    toast.add({ title: `Removed ${removeApp.value.title}`, color: 'success' })
    removeApp.value = null
    await refresh()
  } catch (err: unknown) {
    toast.add({
      title: 'Remove failed',
      description: (err as { data?: { statusMessage?: string } } | null)?.data?.statusMessage,
      color: 'error'
    })
  } finally {
    removing.value = false
  }
}

useHead({ title: 'Apps' })
</script>

<template>
  <div class="space-y-4">
    <DefineRow v-slot="{ app }">
      <div class="flex items-center justify-between gap-3">
        <div class="flex items-start gap-3 min-w-0">
          <AppIcon
            :name="app.icon"
            class="size-6 mt-1 shrink-0 text-sm"
          />
          <div class="min-w-0">
            <div class="font-medium flex items-center gap-2">
              {{ app.title }}
              <span
                v-if="app.title !== app.id"
                class="text-xs font-normal text-(--ui-text-dimmed)"
              >{{ app.id }}</span>
              <UBadge
                v-if="!app.installed"
                color="warning"
                variant="subtle"
                size="sm"
              >
                Layer not installed
              </UBadge>
              <UBadge
                v-else-if="app.scope === 'user'"
                color="neutral"
                variant="subtle"
                size="sm"
              >
                Personal
              </UBadge>
            </div>
            <div
              v-if="app.description"
              class="text-xs text-(--ui-text-muted)"
            >
              {{ app.description }}
            </div>
          </div>
        </div>
        <UButton
          v-if="!app.installed"
          color="error"
          variant="soft"
          size="sm"
          icon="i-lucide-trash-2"
          class="shrink-0"
          @click="removeApp = app"
        >
          Remove
        </UButton>
        <div
          v-else-if="app.scope === 'user'"
          class="flex items-center gap-2 shrink-0"
        >
          <UButton
            variant="outline"
            color="neutral"
            size="sm"
            icon="i-lucide-users"
            @click="openUsers(app)"
          >
            Users
          </UButton>
          <USelectMenu
            :model-value="personalStatusValue(app.status)"
            :items="PERSONAL_STATUS_OPTIONS"
            value-key="value"
            label-key="label"
            :search="false"
            :color="personalStatusMeta(app.status).color"
            variant="outline"
            size="sm"
            class="w-44 shrink-0"
            @update:model-value="(v: AppStatus) => onSetStatus(app, v)"
          >
            <template #leading>
              <UIcon
                :name="personalStatusMeta(app.status).icon"
                class="size-4"
              />
            </template>
            <template #item="{ item }">
              <div class="flex items-start gap-2 py-0.5">
                <UIcon
                  :name="(item as typeof PERSONAL_STATUS_OPTIONS[number]).icon"
                  class="size-4 mt-0.5 shrink-0"
                />
                <div>
                  <div class="font-medium leading-tight">
                    {{ (item as typeof PERSONAL_STATUS_OPTIONS[number]).label }}
                  </div>
                  <div class="text-xs text-(--ui-text-muted) leading-tight mt-0.5">
                    {{ (item as typeof PERSONAL_STATUS_OPTIONS[number]).description }}
                  </div>
                </div>
              </div>
            </template>
          </USelectMenu>
        </div>
        <!-- Single-tenant: a plain on/off switch. "On" stores `default` (shown
             in the launcher); "off" stores `disabled` (hidden). The `available`
             tier is multi-tenant-only (it means "org admin must opt in"), so it
             isn't offered here. `host_controlled` is multi-tenant-only too and
             reads as off. -->
        <div
          v-else-if="!tenancyEnabled"
          class="flex items-center gap-2 shrink-0"
        >
          <UButton
            variant="outline"
            color="neutral"
            size="sm"
            icon="i-lucide-users"
            @click="teamsApp = app"
          >
            Teams
          </UButton>
          <span class="text-sm text-(--ui-text-muted)">
            {{ app.status === 'disabled' || app.status === 'host_controlled' ? 'Disabled' : 'Enabled' }}
          </span>
          <USwitch
            :model-value="app.status !== 'disabled' && app.status !== 'host_controlled'"
            size="lg"
            @update:model-value="(v: boolean) => onSetStatus(app, v ? 'default' : 'disabled')"
          />
        </div>
        <div
          v-else
          class="flex items-center gap-2 shrink-0"
        >
          <UButton
            variant="outline"
            color="neutral"
            size="sm"
            icon="i-lucide-building-2"
            @click="openOrgs(app)"
          >
            Orgs
          </UButton>
          <USelectMenu
            :model-value="app.status"
            :items="STATUS_OPTIONS"
            value-key="value"
            label-key="label"
            :search="false"
            :color="statusMeta(app.status).color"
            variant="outline"
            size="sm"
            class="w-44 shrink-0"
            @update:model-value="(v: AppStatus) => onSetStatus(app, v)"
          >
            <template #leading>
              <UIcon
                :name="statusMeta(app.status).icon"
                class="size-4"
              />
            </template>
            <template #item="{ item }">
              <div class="flex items-start gap-2 py-0.5">
                <UIcon
                  :name="(item as typeof STATUS_OPTIONS[number]).icon"
                  class="size-4 mt-0.5 shrink-0"
                />
                <div>
                  <div class="font-medium leading-tight">
                    {{ (item as typeof STATUS_OPTIONS[number]).label }}
                  </div>
                  <div class="text-xs text-(--ui-text-muted) leading-tight mt-0.5">
                    {{ (item as typeof STATUS_OPTIONS[number]).description }}
                  </div>
                </div>
              </div>
            </template>
          </USelectMenu>
        </div>
      </div>
    </DefineRow>

    <header>
      <div class="flex items-center justify-between gap-3">
        <h1 class="text-2xl font-bold">
          Apps
        </h1>
        <div
          v-if="arranging"
          class="flex items-center gap-2"
        >
          <UButton
            v-if="customized"
            color="error"
            variant="outline"
            icon="i-lucide-rotate-ccw"
            :disabled="saving"
            @click="onResetOrder"
          >
            Reset order
          </UButton>
          <UButton
            icon="i-lucide-plus"
            :disabled="saving"
            @click="arrangement.openAdd()"
          >
            Add category
          </UButton>
        </div>
      </div>
      <p class="text-sm text-(--ui-text-muted)">
        <template v-if="tenancyEnabled">
          Set the global availability for each app. Each option is described in the dropdown.
        </template>
        <template v-else>
          Enable or disable each app for this instance.
        </template>
      </p>
    </header>

    <div
      v-if="pending && apps.length === 0"
      class="text-sm text-(--ui-text-muted)"
    >
      Loading...
    </div>

    <template v-else>
      <AppCategoryList
        v-if="arranging"
        :arrangement="arrangement"
      >
        <template #row="{ app }">
          <ReuseRow :app="app" />
        </template>
      </AppCategoryList>
      <UCard
        v-if="arranging && otherApps.length > 0"
        :ui="{ body: 'p-0 sm:p-0' }"
      >
        <template #header>
          <h2 class="font-semibold">
            Personal and other apps
          </h2>
        </template>
        <ul class="divide-y divide-(--ui-border)">
          <li
            v-for="app in otherApps"
            :key="app.id"
            class="p-4"
          >
            <ReuseRow :app="app" />
          </li>
        </ul>
      </UCard>
      <ul
        v-else-if="!arranging"
        class="divide-y divide-(--ui-border) border border-(--ui-border) rounded-md"
      >
        <li
          v-for="app in otherApps"
          :key="app.id"
          class="p-4"
        >
          <ReuseRow :app="app" />
        </li>
      </ul>
    </template>

    <USlideover
      v-model:open="orgsOpen"
      :title="orgsApp ? `${orgsApp.title} — orgs` : ''"
      description="Turn this app on or off per org. Changes made here are marked as set by the host. Org admins can change them unless the app is host controlled."
    >
      <template #body>
        <div
          v-if="appOrgsLoading && appOrgs.length === 0"
          class="text-sm text-(--ui-text-muted)"
        >
          Loading...
        </div>
        <div
          v-else-if="appOrgs.length === 0"
          class="text-sm text-(--ui-text-muted)"
        >
          No organizations yet.
        </div>
        <p
          v-else-if="orgsApp?.status === 'disabled'"
          class="text-sm text-(--ui-text-muted) mb-3"
        >
          This app is disabled for every org. Change its status to enable it per org.
        </p>
        <ul
          v-if="appOrgs.length > 0"
          class="divide-y divide-(--ui-border) border border-(--ui-border) rounded-md"
        >
          <li
            v-for="org in appOrgs"
            :key="org.id"
            class="flex items-center justify-between gap-3 p-3"
          >
            <div class="min-w-0">
              <div class="font-medium truncate">
                {{ org.name }}
              </div>
              <div class="text-xs text-(--ui-text-muted)">
                @{{ org.slug }}
                <template v-if="org.requiredBy?.length">
                  · required by {{ org.requiredBy.join(', ') }}
                </template>
                <template v-else-if="org.source === 'host'">
                  · set by host
                </template>
                <template v-else-if="org.source === 'org_admin'">
                  · set by org admin
                </template>
              </div>
            </div>
            <USwitch
              :model-value="org.enabled"
              :disabled="orgsApp?.status === 'disabled' || togglingOrgId === org.id || !!org.requiredBy?.length"
              @update:model-value="(v: boolean) => onToggleOrg(org, v)"
            />
          </li>
        </ul>
      </template>
    </USlideover>

    <USlideover
      v-model:open="usersOpen"
      :title="usersApp ? `${usersApp.title} — users` : ''"
      description="Turn this app on for groups or for individual users. Each user's data stays theirs in every org."
    >
      <template #body>
        <div class="space-y-3">
          <p
            v-if="appUsersStatus === 'default'"
            class="text-sm text-(--ui-text-muted)"
          >
            This app is on for everyone. Set it to Groups and users to choose who has it.
          </p>
          <p
            v-else-if="appUsersStatus === 'admins'"
            class="text-sm text-(--ui-text-muted)"
          >
            This app is on for host admins only. Set it to Groups and users to choose who has it.
          </p>
          <p
            v-else-if="appUsersStatus === 'disabled'"
            class="text-sm text-(--ui-text-muted)"
          >
            This app is disabled for everyone. Set it to Groups and users to choose who has it.
          </p>
          <USeparator label="Groups" />
          <div
            v-if="appGroups.length === 0"
            class="text-sm text-(--ui-text-muted)"
          >
            No groups yet. Create them under Groups.
          </div>
          <ul
            v-else
            class="divide-y divide-(--ui-border) border border-(--ui-border) rounded-md"
          >
            <li
              v-for="g in appGroups"
              :key="g.id"
              class="flex items-center justify-between gap-3 p-3"
            >
              <div class="min-w-0 flex items-center gap-3">
                <GroupAvatar
                  :name="g.name"
                  :icon="g.icon"
                  :image="g.image"
                  size="sm"
                />
                <div class="min-w-0">
                  <div class="font-medium truncate flex items-center gap-2">
                    {{ g.name }}
                    <UBadge
                      v-if="g.archived"
                      color="neutral"
                      variant="subtle"
                      size="sm"
                    >
                      Archived
                    </UBadge>
                  </div>
                  <div class="text-xs text-(--ui-text-muted)">
                    {{ g.member_count }} {{ g.member_count === 1 ? 'member' : 'members' }}
                  </div>
                </div>
              </div>
              <USwitch
                :model-value="g.selected"
                :disabled="!appUsersPickable || savingGroups || (g.archived && !g.selected)"
                @update:model-value="(v: boolean) => onToggleGroup(g, v)"
              />
            </li>
          </ul>
          <USeparator label="Users" />
          <UInput
            v-model="usersSearch"
            icon="i-lucide-search"
            placeholder="Search by name or email"
            class="w-full"
          />
          <div
            v-if="appUsersLoading && appUsers.length === 0"
            class="text-sm text-(--ui-text-muted)"
          >
            Loading...
          </div>
          <div
            v-else-if="appUsers.length === 0"
            class="text-sm text-(--ui-text-muted)"
          >
            No users found.
          </div>
          <ul
            v-else
            class="divide-y divide-(--ui-border) border border-(--ui-border) rounded-md"
          >
            <li
              v-for="u in appUsers"
              :key="u.id"
              class="flex items-center justify-between gap-3 p-3"
            >
              <div class="min-w-0">
                <div class="font-medium truncate">
                  {{ u.display_name || u.email }}
                </div>
                <div class="text-xs text-(--ui-text-muted) truncate">
                  {{ u.email }}<template v-if="u.viaGroup && !u.granted && appUsersPickable">
                    · through a group
                  </template>
                </div>
              </div>
              <USwitch
                :model-value="u.enabled"
                :disabled="!appUsersPickable || (u.viaGroup && !u.granted) || togglingUserId === u.id"
                @update:model-value="(v: boolean) => onToggleUser(u, v)"
              />
            </li>
          </ul>
          <p
            v-if="appUsersTotal > appUsers.length"
            class="text-xs text-(--ui-text-muted)"
          >
            Showing {{ appUsers.length }} of {{ appUsersTotal }}. Search to find someone else.
          </p>
        </div>
      </template>
    </USlideover>

    <UModal v-model:open="removeOpen">
      <template #content>
        <div class="p-6 space-y-4">
          <h2 class="text-lg font-semibold">
            Remove {{ removeApp?.title }}?
          </h2>
          <p class="text-sm">
            This removes the app from the catalog along with every org's on/off
            setting for it. The app's own data tables are left in place.
          </p>
          <div class="flex gap-2 justify-end">
            <UButton
              variant="ghost"
              @click="removeApp = null"
            >
              Cancel
            </UButton>
            <UButton
              color="error"
              :loading="removing"
              @click="onRemove"
            >
              Remove
            </UButton>
          </div>
        </div>
      </template>
    </UModal>

    <AppGroupsModal
      v-model:open="teamsOpen"
      :endpoint="teamsApp ? `/api/admin/apps/${teamsApp.id}/groups` : null"
      :title="teamsApp ? `Who can open ${teamsApp.title}` : ''"
    />
  </div>
</template>
