<script setup lang="ts">
// Comment input: the rich text editor as a comment box (lists, links, "@"
// people, "#" cards and, given `imageUploadUrl`, images) + submit button, with
// Cmd/Ctrl+Enter as the keyboard shortcut. `submit` is a function prop so the
// composer can await the API round-trip — the draft clears only on success
// and errors render inline. `option` adds a checkbox beside the button, whose
// state goes to `submit` and resets after a post.
const props = defineProps<{
  submit: (body: string, option: boolean) => Promise<unknown>
  placeholder?: string
  /** Where a pasted, dropped or picked image uploads. */
  imageUploadUrl?: string
  /** The send button's label; defaults to Comment. */
  submitLabel?: string
  /** 'warning' makes the box and its button amber, for an internal note. */
  tone?: 'warning'
  /** A short line beside the button. */
  hint?: string
  /** The label of a checkbox beside the button. */
  option?: string
}>()

interface CommentBox {
  value: () => string
  empty: boolean
  uploading: boolean
}

const box = ref<CommentBox | null>(null)
// Bumped after a post, so a fresh, empty box replaces the sent one.
const boxKey = ref(0)
const sending = ref(false)
const error = ref<string | null>(null)
const optionOn = ref(false)

const canSend = computed(() => !!box.value && !box.value.empty && !box.value.uploading && !sending.value)

async function send() {
  if (!canSend.value) return
  const body = box.value!.value()
  if (!body) return
  sending.value = true
  error.value = null
  try {
    await props.submit(body, optionOn.value)
    boxKey.value++
    optionOn.value = false
  } catch (err) {
    error.value = recordsErrorMessage(err, 'Failed to post comment')
  } finally {
    sending.value = false
  }
}
</script>

<template>
  <div class="space-y-2">
    <RecordsFieldsRichTextField
      ref="box"
      :key="boxKey"
      model-value=""
      composer
      :placeholder="placeholder ?? 'Write a comment… (/ for lists and more)'"
      :image-upload-url="imageUploadUrl"
      :tone="tone"
      @submit="send"
    />
    <UAlert
      v-if="error"
      color="error"
      :title="error"
    />
    <div class="flex flex-wrap items-center justify-end gap-3">
      <UCheckbox
        v-if="option"
        v-model="optionOn"
        :label="option"
        :color="tone === 'warning' ? 'warning' : 'primary'"
      />
      <span
        v-if="hint"
        class="me-auto text-xs text-(--ui-text-muted)"
      >{{ hint }}</span>
      <UButton
        size="sm"
        :color="tone === 'warning' ? 'warning' : 'primary'"
        :variant="tone === 'warning' ? 'soft' : 'solid'"
        :class="tone === 'warning' ? 'text-amber-800 dark:text-amber-300' : ''"
        icon="i-lucide-send"
        :loading="sending"
        :disabled="!canSend"
        @click="send"
      >
        {{ submitLabel ?? 'Comment' }}
      </UButton>
    </div>
  </div>
</template>
