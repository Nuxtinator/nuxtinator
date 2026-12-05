<script setup lang="ts">
// The feedback app's sidebar: its projects, New project, and Feedback
// settings. Docked on large screens, a drawer on small ones.
import type { FeedbackProject } from '../../utils/feedback-types'

defineProps<{
  projects: FeedbackProject[]
  selectedId: string | null
  canManage: boolean
}>()

const emit = defineEmits<{
  addProject: []
  settings: []
}>()

const open = defineModel<boolean>('open', { default: false })

function onSettings() {
  emit('settings')
  open.value = false
}
</script>

<template>
  <SidebarPanel class="hidden lg:flex w-64 shrink-0">
    <template #header>
      <div class="flex items-center justify-between gap-2">
        <h2 class="text-xl font-semibold">
          Feedback
        </h2>
        <UButton
          v-if="canManage"
          icon="i-lucide-plus"
          variant="ghost"
          color="neutral"
          size="sm"
          aria-label="New project"
          @click="emit('addProject')"
        />
      </div>
    </template>
    <FeedbackSidebarList
      :projects="projects"
      :selected-id="selectedId"
      class="-mx-1"
    />
    <template
      v-if="canManage"
      #footer
    >
      <button
        type="button"
        class="flex items-center gap-3 px-3 py-2 -mx-1 rounded-md text-sm w-full text-left transition-colors
               text-(--ui-text-muted) hover:bg-(--ui-bg-accented) hover:text-(--ui-text)"
        @click="onSettings"
      >
        <UIcon
          name="i-lucide-settings"
          class="size-5 shrink-0"
        />
        <span>Feedback settings</span>
      </button>
    </template>
  </SidebarPanel>

  <USlideover
    v-model:open="open"
    side="left"
    :ui="{ content: 'max-w-xs' }"
  >
    <template #content>
      <SidebarPanel class="border-r-0">
        <template #header>
          <div class="flex items-center justify-between">
            <h2 class="text-xl font-semibold">
              Feedback
            </h2>
            <UButton
              icon="i-lucide-x"
              variant="ghost"
              color="neutral"
              aria-label="Close menu"
              @click="open = false"
            />
          </div>
        </template>
        <FeedbackSidebarList
          :projects="projects"
          :selected-id="selectedId"
          @select="open = false"
        />
        <template
          v-if="canManage"
          #footer
        >
          <div class="flex flex-col gap-1">
            <button
              type="button"
              class="flex items-center gap-3 px-3 py-2 rounded-md text-sm w-full text-left transition-colors
                     text-(--ui-text-muted) hover:bg-(--ui-bg-accented) hover:text-(--ui-text)"
              @click="open = false; emit('addProject')"
            >
              <UIcon
                name="i-lucide-plus"
                class="size-5 shrink-0"
              />
              <span>New project</span>
            </button>
            <button
              type="button"
              class="flex items-center gap-3 px-3 py-2 rounded-md text-sm w-full text-left transition-colors
                     text-(--ui-text-muted) hover:bg-(--ui-bg-accented) hover:text-(--ui-text)"
              @click="onSettings"
            >
              <UIcon
                name="i-lucide-settings"
                class="size-5 shrink-0"
              />
              <span>Feedback settings</span>
            </button>
          </div>
        </template>
      </SidebarPanel>
    </template>
  </USlideover>
</template>
