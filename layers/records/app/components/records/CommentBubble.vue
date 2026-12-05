<script setup lang="ts">
// One comment: author name, relative time, edited marker, the body as
// formatted rich text, and an edit/delete menu on the caller's own comments.
// Editing happens inline in the same editor as a comment box; `save` and
// `remove` report the intent upward — the parent owns the API round-trip,
// and the body prop self-corrects if the server rejects the edit.
import type { RecordsCommentItem } from '../../composables/useRecordsTimeline'

const props = defineProps<{
  comment: RecordsCommentItem
  /** Whether the comment belongs to the current user (shows the menu). */
  own: boolean
  /** Where an image added while editing uploads. */
  imageUploadUrl?: string
  /** Set on types whose comments are internal notes: tints it and shows the label with a lock. */
  internalLabel?: string
  /** A card beside its avatar on a conversation's line, instead of a row. */
  card?: boolean
}>()

const emit = defineEmits<{
  save: [body: string]
  remove: []
}>()

const avatar = computed(() => userAvatarProps({
  id: props.comment.authorId,
  name: props.comment.authorName,
  image: props.comment.authorAvatarUrl
}))

interface CommentBox {
  value: () => string
  changed: () => boolean
  empty: boolean
  uploading: boolean
}

const editing = ref(false)
const box = ref<CommentBox | null>(null)
const canSave = computed(() => !!box.value && !box.value.empty && !box.value.uploading)

function startEdit() {
  editing.value = true
}

function saveEdit() {
  if (!canSave.value) return
  const body = box.value!.value()
  if (!body || !box.value!.changed()) {
    editing.value = false
    return
  }
  editing.value = false
  emit('save', body)
}

const menuItems = computed(() => [[
  { label: 'Edit', icon: 'i-lucide-pencil', onSelect: startEdit },
  { label: 'Delete', icon: 'i-lucide-trash-2', color: 'error' as const, onSelect: () => emit('remove') }
]])
</script>

<template>
  <div
    class="flex gap-3"
    :class="card ? 'py-2' : ['px-4 py-3', internalLabel ? 'bg-amber-50 dark:bg-amber-950/40' : '']"
  >
    <UAvatar
      v-bind="avatar"
      size="sm"
      class="shrink-0 mt-0.5"
      :class="card ? 'relative z-10 ring-4 ring-(--ui-bg)' : ''"
    />
    <div
      class="min-w-0 flex-1"
      :class="card
        ? ['rounded-lg border overflow-hidden', internalLabel ? 'border-amber-300 dark:border-amber-700' : 'border-(--ui-border)']
        : 'space-y-1'"
    >
      <div
        class="flex items-center gap-2"
        :class="card ? ['px-3 py-1.5 border-b', internalLabel ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800' : 'bg-(--ui-bg-elevated) border-(--ui-border)'] : ''"
      >
        <span class="text-sm font-medium truncate">{{ comment.authorName }}</span>
        <span
          v-if="internalLabel"
          class="inline-flex items-center gap-1 text-xs font-medium text-amber-800 dark:text-amber-300 whitespace-nowrap"
        ><UIcon
          name="i-lucide-lock"
          class="size-3"
        />{{ internalLabel }}</span>
        <RelativeTime
          :value="comment.createdAt"
          class="text-xs text-(--ui-text-muted)"
        />
        <span
          v-if="comment.viaClient"
          class="text-xs text-(--ui-text-muted) whitespace-nowrap"
        >via {{ comment.viaClient }}</span>
        <span
          v-if="comment.editedAt"
          class="text-xs text-(--ui-text-muted)"
        >(edited)</span>
        <UDropdownMenu
          v-if="own && !editing"
          :items="menuItems"
          class="ms-auto"
        >
          <UButton
            icon="i-lucide-ellipsis"
            color="neutral"
            variant="ghost"
            size="xs"
            aria-label="Comment actions"
          />
        </UDropdownMenu>
      </div>

      <div :class="card ? 'px-3 py-2.5 space-y-2' : 'space-y-1'">
        <template v-if="editing">
          <RecordsFieldsRichTextField
            ref="box"
            :model-value="comment.body"
            :images="comment.images"
            :image-upload-url="imageUploadUrl"
            composer
            autofocus
            @submit="saveEdit"
          />
          <div class="flex justify-end gap-2">
            <UButton
              color="neutral"
              variant="ghost"
              size="xs"
              @click="editing = false"
            >
              Cancel
            </UButton>
            <UButton
              size="xs"
              :disabled="!canSave"
              @click="saveEdit"
            >
              Save
            </UButton>
          </div>
        </template>
        <RecordsFieldsRichTextField
          v-else
          :model-value="comment.body"
          :images="comment.images"
          readonly
          class="break-words"
        />
      </div>
    </div>
  </div>
</template>
