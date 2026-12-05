<script setup lang="ts">
// The Feedback app's front door: opens the project used last, else the first
// one. With no projects yet, offers to make one.
import type { FeedbackProject } from '../../utils/feedback-types'
import { lastFeedbackProject, useFeedbackProjects } from '../../composables/useFeedbackProjects'

definePageMeta({ middleware: 'auth' })

const router = useRouter()
const { hasPermission } = usePermissions()
const { projects, loaded, error, ensure, upsert } = useFeedbackProjects()
const canManage = computed(() => hasPermission('feedback.write'))

onMounted(async () => {
  await ensure()
  const last = lastFeedbackProject()
  const target = projects.value.find(p => p.id === last) ?? projects.value[0]
  if (target) router.replace(`/feedback/projects/${target.id}`)
})

const modalOpen = ref(false)
const settingsOpen = ref(false)
const sidebarOpen = ref(false)
function onSaved(p: FeedbackProject) {
  upsert(p)
  router.push(`/feedback/projects/${p.id}`)
}

useHead({ title: 'Feedback' })
</script>

<template>
  <div class="flex h-[calc(100vh-57px)] min-h-0 -mx-4 sm:-mx-6 lg:-mx-8 -my-6 lg:-my-8">
    <FeedbackSidebar
      v-model:open="sidebarOpen"
      :projects="projects"
      :selected-id="null"
      :can-manage="canManage"
      @add-project="modalOpen = true"
      @settings="settingsOpen = true"
    />
    <section class="flex-1 grid place-items-center p-6">
      <UAlert
        v-if="error"
        color="error"
        :title="error"
        class="max-w-md"
      />
      <UIcon
        v-else-if="!loaded || projects.length > 0"
        name="i-lucide-loader-circle"
        class="size-6 animate-spin text-(--ui-text-muted)"
      />
      <div
        v-else
        class="text-center space-y-4 max-w-sm"
      >
        <UIcon
          name="i-lucide-inbox"
          class="size-10 text-(--ui-text-dimmed)"
        />
        <p class="text-(--ui-text-muted)">
          No projects yet. A project collects the feedback one site sends.
        </p>
        <UButton
          v-if="canManage"
          icon="i-lucide-plus"
          @click="modalOpen = true"
        >
          New project
        </UButton>
      </div>
    </section>
    <FeedbackProjectModal
      v-model:open="modalOpen"
      :project="null"
      @saved="onSaved"
    />
    <FeedbackSettingsModal v-model:open="settingsOpen" />
  </div>
</template>
