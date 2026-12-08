<script setup lang="ts">
// Detail header: back link to the list (a page) or a close button (a
// dialog), click-to-rename name (only when the caller can edit this record),
// a status badge colored from the status field's option settings, the
// caller's extra buttons (`actions` slot), the share popover (share/unshare
// land on the record's timeline, hence the shareChanged re-emit), and a
// ⋯ menu holding the confirm-gated Delete. `canEdit`/`canShare`/`canDelete` are the record detail's
// server-evaluated capabilities; the page owns the actual delete call, so
// `deleting` keeps the confirm modal's button spinning until it navigates
// away (or fails and closes via the page resetting the flag).
import type { RecordsFieldSetting } from '../../utils/field-kinds'
import type { RecordDetail } from '../../composables/useRecordsRecord'

const props = defineProps<{
  record: RecordDetail
  statusField: RecordsFieldSetting | null
  /** Where the back link goes; without it there is no back link. */
  backTo?: string | null
  backLabel?: string
  /** `backTo` is the previous history entry: a plain click steps back rather than pushing it again. */
  backInHistory?: boolean
  /** Shows a close button, for a header inside a dialog. */
  closable?: boolean
  canEdit: boolean
  canShare: boolean
  canDelete: boolean
  deleting: boolean
}>()

const emit = defineEmits<{
  rename: [name: string]
  shareChanged: []
  delete: []
  close: []
}>()

const confirmOpen = ref(false)
const moreItems = computed(() => [[
  { label: 'Delete', icon: 'i-lucide-trash-2', color: 'error' as const, onSelect: () => { confirmOpen.value = true } }
]])

const editing = ref(false)
const draft = ref('')
const nameInput = ref<{ inputRef?: HTMLInputElement } | null>(null)

function beginEdit() {
  if (!props.canEdit) return
  draft.value = props.record.name
  editing.value = true
  nextTick(() => nameInput.value?.inputRef?.focus())
}

function commit() {
  if (!editing.value) return
  editing.value = false
  const next = draft.value.trim()
  if (next !== '' && next !== props.record.name) emit('rename', next)
}

function cancel() {
  editing.value = false
}

const router = useRouter()
function onBack(event: MouseEvent, navigate: (e?: MouseEvent) => unknown) {
  const plainClick = event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey
  if (props.backInHistory && plainClick) {
    event.preventDefault()
    router.back()
  } else {
    navigate(event)
  }
}

function blurTarget(event: Event) {
  (event.target as HTMLElement).blur()
}
</script>

<template>
  <div class="space-y-2">
    <NuxtLink
      v-if="backTo"
      v-slot="{ href, navigate }"
      :to="backTo"
      custom
    >
      <a
        :href="href ?? undefined"
        class="inline-flex items-center gap-1 text-sm text-(--ui-text-muted) hover:text-(--ui-text) transition-colors"
        @click="onBack($event, navigate)"
      >
        <UIcon
          name="i-lucide-arrow-left"
          class="size-4"
        />
        {{ backLabel }}
      </a>
    </NuxtLink>

    <div class="flex flex-col-reverse gap-2 sm:flex-row sm:items-start sm:gap-3">
      <div class="flex-1 min-w-0 flex items-center gap-x-3 gap-y-1 flex-wrap">
        <h1
          v-if="!editing"
          class="min-w-0 break-words text-2xl font-bold rounded px-1 -mx-1"
          :class="canEdit ? 'cursor-text hover:bg-(--ui-bg-elevated)' : ''"
          :title="canEdit ? 'Click to rename' : undefined"
          @click="beginEdit"
        >
          {{ record.name || '—' }}
        </h1>
        <UInput
          v-else
          ref="nameInput"
          v-model="draft"
          size="lg"
          class="w-full max-w-md"
          @blur="commit"
          @keydown.enter.prevent="blurTarget"
          @keydown.esc.prevent="cancel"
        />
        <UBadge
          v-if="statusField && record.status"
          :color="recordsOptionColor(statusField, record.status)"
          variant="subtle"
          size="lg"
        >
          {{ recordsOptionLabel(statusField, record.status) }}
        </UBadge>
      </div>
      <!-- Above the title on phones so it keeps the full width; from sm up, h-8 keeps them level with its first line. -->
      <div class="shrink-0 h-8 flex items-center gap-2 self-end sm:self-auto">
        <slot name="actions" />
        <RecordsSharePopover
          :record-id="record.id"
          :type-key="record.typeKey"
          :can-share="canShare"
          @changed="emit('shareChanged')"
        />
        <UDropdownMenu
          v-if="canDelete"
          :items="moreItems"
          :content="{ align: 'end' }"
        >
          <UButton
            icon="i-lucide-ellipsis"
            color="neutral"
            variant="outline"
            size="sm"
            aria-label="More actions"
          />
        </UDropdownMenu>
        <UButton
          v-if="closable"
          icon="i-lucide-x"
          color="neutral"
          variant="ghost"
          size="sm"
          aria-label="Close"
          @click="emit('close')"
        />
      </div>
    </div>

    <UModal
      v-model:open="confirmOpen"
      :dismissible="!deleting"
    >
      <template #content>
        <div class="p-6 space-y-4">
          <h2 class="text-lg font-semibold">
            Delete {{ record.name || 'this record' }}?
          </h2>
          <p class="text-sm text-(--ui-text-muted)">
            This permanently deletes the record and its timeline. It can't be undone.
          </p>
          <div class="flex justify-end gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              :disabled="deleting"
              @click="confirmOpen = false"
            >
              Cancel
            </UButton>
            <UButton
              color="error"
              :loading="deleting"
              @click="emit('delete')"
            >
              Delete
            </UButton>
          </div>
        </div>
      </template>
    </UModal>
  </div>
</template>
