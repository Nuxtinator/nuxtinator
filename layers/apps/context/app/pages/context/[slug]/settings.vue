<script setup lang="ts">
definePageMeta({ middleware: 'auth' })

const route = useRoute()
const router = useRouter()
const slug = computed(() => String(route.params.slug ?? ''))

interface PortfolioRow {
  id: string
  slug: string
  name: string
  color: string | null
  icon_url: string | null
  visibility: 'org' | 'teams'
  teams: { id: string, name: string, archived: boolean }[]
}

const { data } = await useAsyncData(
  () => `context-portfolio-settings-${slug.value}`,
  () => $fetch<PortfolioRow>(`/api/context/portfolios/${slug.value}`)
)
const form = reactive({
  name: data.value?.name ?? '',
  color: data.value?.color ?? '#7c3aed',
  visibility: (data.value?.visibility ?? 'org') as string,
  teamIds: data.value?.teams.map(t => t.id) ?? []
})
const toast = useToast()
const saving = ref(false)
const deleteOpen = ref(false)
const deleting = ref(false)
const sidebarOpen = ref(false)

watch(data, (next) => {
  if (next) {
    form.name = next.name
    form.color = next.color ?? '#7c3aed'
    form.visibility = next.visibility
    form.teamIds = next.teams.map(t => t.id)
  }
})

async function save() {
  saving.value = true
  try {
    data.value = await $fetch<PortfolioRow>(`/api/context/portfolios/${slug.value}`, {
      method: 'PATCH',
      body: {
        name: form.name,
        color: form.color || null,
        visibility: form.visibility,
        teamIds: form.visibility === 'teams' ? form.teamIds : []
      }
    })
    await refreshNuxtData('context-sidebar-portfolios')
  } catch (e) {
    toast.add({ title: (e as { statusMessage?: string }).statusMessage ?? 'Could not save.', color: 'error' })
  } finally {
    saving.value = false
  }
}

async function deletePortfolio() {
  deleting.value = true
  try {
    await $fetch(`/api/context/portfolios/${slug.value}`, { method: 'DELETE' })
    deleteOpen.value = false
    await refreshNuxtData('context-sidebar-portfolios')
    router.push('/context')
  } finally {
    deleting.value = false
  }
}

useHead({ title: () => data.value?.name ? `Settings · ${data.value.name}` : 'Portfolio settings' })
</script>

<template>
  <div class="flex h-[calc(100vh-57px)] -mx-4 sm:-mx-6 lg:-mx-8 -my-6 lg:-my-8">
    <ContextSidebar v-model:open="sidebarOpen" />

    <section class="flex-1 flex flex-col min-w-0 border-l-0 lg:border-l border-(--ui-border) overflow-hidden">
      <header class="flex items-center gap-2 px-3 py-2 border-b border-(--ui-border) bg-(--ui-bg)">
        <UButton
          class="lg:hidden"
          icon="i-lucide-menu"
          variant="ghost"
          color="neutral"
          size="sm"
          aria-label="Open sidebar"
          @click="sidebarOpen = true"
        />
        <UButton variant="ghost" icon="i-lucide-arrow-left" size="sm" :to="`/context/${slug}`" />
        <h1 class="font-semibold">
          Portfolio settings
        </h1>
      </header>

      <div class="flex-1 overflow-auto p-6">
        <div class="max-w-2xl mx-auto space-y-8">
          <section class="space-y-4">
            <h2 class="text-lg font-semibold">
              Basics
            </h2>
            <UFormField label="Name">
              <UInput v-model="form.name" />
            </UFormField>
            <UFormField label="Color">
              <UInput v-model="form.color" type="color" />
            </UFormField>
            <UFormField label="Icon">
              <ContextIconUpload :slug="slug" :icon-url="data?.icon_url ?? null" />
            </UFormField>
            <TeamAccessField
              v-model:visibility="form.visibility"
              v-model:team-ids="form.teamIds"
              app-id="context"
              :current-teams="data?.teams"
            />
            <UButton color="primary" :loading="saving" @click="save">
              Save
            </UButton>
          </section>

          <section class="space-y-4">
            <h2 class="text-lg font-semibold">
              Sections
            </h2>
            <p class="text-sm text-(--ui-text-muted)">
              Drag a section, or use the arrows, to change the order it appears in. Removing a
              section keeps its content; it comes back if you add the section again.
            </p>
            <ContextSectionsManager :slug="slug" />
          </section>

          <section class="space-y-4 border-t border-(--ui-border) pt-8">
            <h2 class="text-lg font-semibold text-(--ui-error)">
              Danger zone
            </h2>
            <UButton color="error" variant="outline" @click="deleteOpen = true">
              Delete portfolio
            </UButton>
          </section>
        </div>
      </div>
    </section>

    <ContextConfirmModal
      v-model:open="deleteOpen"
      :title="`Delete ${form.name || 'this portfolio'}?`"
      description="This deletes every section, version, and comment in the portfolio. It cannot be undone."
      confirm-label="Delete"
      :loading="deleting"
      @confirm="deletePortfolio"
    />
  </div>
</template>
