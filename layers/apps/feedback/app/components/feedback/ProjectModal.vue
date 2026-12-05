<script setup lang="ts">
// Create a project, or change one: name, description, who can see it, and for
// an existing project the widget settings (its key, the sites allowed to sign
// people in, testing mode) and who hears about new feedback. Deleting a
// project deletes its feedback, after a confirm.
import type { FeedbackBoardUser, FeedbackProject } from '../../utils/feedback-types'

const props = defineProps<{
  /** The project to change; null creates one. */
  project: FeedbackProject | null
}>()

const emit = defineEmits<{
  saved: [project: FeedbackProject]
  deleted: [id: string]
}>()

const open = defineModel<boolean>('open', { default: false })

const toast = useToast()
const confirmAction = useConfirm()

const form = ref({
  name: '',
  description: '',
  allowedOrigins: '',
  notifyUserIds: [] as string[],
  testingMode: false,
  visibility: 'org',
  teamIds: [] as string[],
  fresh: false
})
const busy = ref(false)
const users = ref<FeedbackBoardUser[]>([])
const copied = ref(false)

const editing = computed(() => !!props.project)

watch(open, (isOpen) => {
  if (!isOpen) return
  const p = props.project
  const notify = p?.post_meta?.notify_user_ids
  form.value = {
    name: p?.name ?? '',
    description: p?.description ?? '',
    allowedOrigins: (p?.allowed_origins ?? []).join('\n'),
    notifyUserIds: Array.isArray(notify) ? notify.filter((v): v is string => typeof v === 'string') : [],
    testingMode: p?.post_meta?.widget_mode === 'testing',
    visibility: p?.visibility ?? 'org',
    teamIds: (p?.teams ?? []).map(t => t.id),
    fresh: !p
  }
  copied.value = false
  users.value = []
  if (p) {
    $fetch<{ users: FeedbackBoardUser[] }>('/api/feedback/assignees', { query: { project_id: p.id } })
      .then((res) => {
        if (props.project?.id === p.id) users.value = res.users
      })
      .catch(() => {})
  }
})

// Picker items for the notify list: the candidates plus any selected id that
// no longer matches one, so a removed user still shows and can be unselected.
const userItems = computed(() => {
  const candidates = users.value.map(u => ({ id: u.id, label: u.display_name || 'Unnamed user' }))
  const known = new Set(candidates.map(u => u.id))
  const stale = form.value.notifyUserIds.filter(id => !known.has(id)).map(id => ({ id, label: 'Removed user' }))
  return [...candidates, ...stale]
})

// The allowed-origins textarea accepts one origin per line (commas/spaces also
// split). The server re-validates and normalizes, so loose parsing is fine.
function parseOrigins(value: string): string[] {
  return value.split(/[\s,]+/).map(s => s.trim()).filter(Boolean)
}

// Visibility and teams, only when they differ from what the project has, so
// saving other fields never re-runs the team checks.
function teamAccessChanges(p: FeedbackProject | null) {
  const { visibility, teamIds } = form.value
  const before = (p?.teams ?? []).map(t => t.id).sort().join(',')
  const changed = visibility !== (p?.visibility ?? 'org')
    || (visibility === 'teams' && [...teamIds].sort().join(',') !== before)
  return changed ? { visibility, teamIds: visibility === 'teams' ? teamIds : [] } : {}
}

const canSave = computed(() => !!form.value.name.trim() && (form.value.visibility !== 'teams' || form.value.teamIds.length > 0))

async function save() {
  if (!canSave.value) return
  busy.value = true
  try {
    const p = props.project
    let saved: FeedbackProject
    if (!p) {
      saved = await $fetch<FeedbackProject>('/api/feedback/projects', {
        method: 'POST',
        body: { name: form.value.name.trim(), description: form.value.description, ...teamAccessChanges(null) }
      })
    } else {
      // The PATCH replaces post_meta whole, so the notify list rides alongside
      // the project's other keys.
      const post_meta: Record<string, unknown> = { ...(p.post_meta ?? {}), notify_user_ids: form.value.notifyUserIds }
      if (form.value.testingMode) post_meta.widget_mode = 'testing'
      else delete post_meta.widget_mode
      saved = await $fetch<FeedbackProject>(`/api/feedback/projects/${p.id}`, {
        method: 'PATCH',
        body: {
          name: form.value.name.trim(),
          description: form.value.description,
          allowed_origins: parseOrigins(form.value.allowedOrigins),
          post_meta,
          ...teamAccessChanges(p)
        }
      })
    }
    emit('saved', saved)
    open.value = false
    toast.add({ title: p ? 'Project saved' : `Created ${saved.name}`, color: 'success' })
  } catch (e: any) {
    toast.add({ title: 'Couldn\'t save the project', description: e?.data?.statusMessage, color: 'error' })
  } finally {
    busy.value = false
  }
}

async function remove() {
  const p = props.project
  if (!p) return
  if (!await confirmAction({
    title: `Delete ${p.name}?`,
    description: `Its ${p.counts.open} open item${p.counts.open === 1 ? '' : 's'}, everything closed, and their conversations are deleted too. The people who sent them lose them from their feedback page.`,
    confirmLabel: 'Delete project'
  })) return
  busy.value = true
  try {
    await $fetch(`/api/feedback/projects/${p.id}`, { method: 'DELETE' })
    emit('deleted', p.id)
    open.value = false
    toast.add({ title: `Deleted ${p.name}`, color: 'success' })
  } catch (e: any) {
    toast.add({ title: 'Delete failed', description: e?.data?.statusMessage, color: 'error' })
  } finally {
    busy.value = false
  }
}

async function copyKey() {
  if (!props.project) return
  await navigator.clipboard.writeText(props.project.id)
  copied.value = true
  setTimeout(() => {
    copied.value = false
  }, 1500)
}
</script>

<template>
  <UModal
    v-model:open="open"
    :title="editing ? 'Project settings' : 'New project'"
  >
    <template #body>
      <form
        id="feedback-project-form"
        class="space-y-5"
        @submit.prevent="save"
      >
        <UFormField
          label="Name"
          required
        >
          <UInput
            v-model="form.name"
            placeholder="e.g., Website"
            autofocus
            class="w-full"
          />
        </UFormField>
        <UFormField label="Description">
          <UTextarea
            v-model="form.description"
            :rows="2"
            class="w-full"
          />
        </UFormField>
        <TeamAccessField
          v-model:visibility="form.visibility"
          v-model:team-ids="form.teamIds"
          v-model:fresh="form.fresh"
          app-id="feedback"
          :current-teams="project?.teams ?? []"
        />
        <template v-if="project">
          <UFormField>
            <template #label>
              Project key
              <InfoTip text="Pass this value as the feedback widget's projectId when embedding it on a site." />
            </template>
            <UInput
              :model-value="project.id"
              readonly
              class="w-full"
              @focus="($event.target as HTMLInputElement).select()"
            >
              <template #trailing>
                <UButton
                  :icon="copied ? 'i-lucide-check' : 'i-lucide-copy'"
                  variant="link"
                  :color="copied ? 'success' : 'neutral'"
                  size="xs"
                  :aria-label="copied ? 'Copied' : 'Copy project key'"
                  @click="copyKey"
                />
              </template>
            </UInput>
          </UFormField>
          <UFormField>
            <template #label>
              Allowed widget origins
              <InfoTip text="Sites where the feedback widget may sign people in, one per line (e.g. https://app.example.com). Leave empty to turn off sign-in from other sites." />
            </template>
            <UTextarea
              v-model="form.allowedOrigins"
              :rows="3"
              placeholder="https://app.example.com"
              class="w-full"
            />
          </UFormField>
          <UFormField>
            <template #label>
              Testing mode
              <InfoTip text="For sites being tested: the widget shows a labelled &quot;Give feedback&quot; button and, on a visitor's first visit, a note inviting them to report what they find. A site's embed settings can override this." />
            </template>
            <USwitch
              v-model="form.testingMode"
              label="Make the feedback button stand out"
            />
          </UFormField>
          <UFormField>
            <template #label>
              Notify on new feedback
              <InfoTip text="These people get a daily digest of new feedback in this project, and an email when someone answers an item nobody is assigned to. Leave empty to use the default recipients in Feedback settings." />
            </template>
            <USelectMenu
              v-model="form.notifyUserIds"
              :items="userItems"
              value-key="id"
              label-key="label"
              multiple
              :search-input="{ placeholder: 'Search people…' }"
              placeholder="Use default recipients"
              class="w-full"
            />
          </UFormField>
        </template>
      </form>
    </template>
    <template #footer>
      <div class="flex items-center gap-2 w-full">
        <UButton
          v-if="project"
          color="error"
          variant="outline"
          icon="i-lucide-trash-2"
          :disabled="busy"
          @click="remove"
        >
          Delete
        </UButton>
        <div class="ml-auto flex gap-2">
          <UButton
            color="neutral"
            variant="ghost"
            @click="open = false"
          >
            Cancel
          </UButton>
          <UButton
            type="submit"
            form="feedback-project-form"
            :loading="busy"
            :disabled="!canSave"
          >
            {{ project ? 'Save' : 'Create project' }}
          </UButton>
        </div>
      </div>
    </template>
  </UModal>
</template>
