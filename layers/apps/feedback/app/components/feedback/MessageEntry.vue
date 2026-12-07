<script setup lang="ts">
// One message in a feedback item's conversation, as a card on its line: from
// the person who sent it (violet; by email, on their page, or in the widget)
// or from the team to them (green, naming where it went). A team message
// written as rich text shows with its pictures; the one that marked the item
// done says so.
import type { FeedbackMessage } from '../../utils/feedback-types'

const props = defineProps<{
  entry: FeedbackMessage
  recordId: string
  recordType: string
}>()

// The person who sent the item keeps the avatar colour of their report card.
const { info } = useFeedbackItem(() => props.recordId)
const avatar = computed(() => userAvatarProps({
  id: props.entry.direction === 'in' ? (info.value?.submitter?.id ?? props.recordId) : props.entry.authorUserId,
  name: props.entry.authorName
}))

const via = computed(() => {
  const m = props.entry
  if (m.direction === 'out') return m.sentTo ? `emailed ${m.sentTo}` : 'wrote to them'
  switch (m.via) {
    case 'email': return 'replied by email'
    case 'link': return 'replied on their feedback page'
    case 'widget': return 'wrote in the feedback widget'
    default: return ''
  }
})
</script>

<template>
  <div class="flex gap-3 py-2">
    <UAvatar
      v-bind="avatar"
      size="sm"
      class="shrink-0 mt-0.5 relative z-10 ring-4 ring-(--ui-bg)"
    />
    <div
      class="min-w-0 flex-1 rounded-lg border overflow-hidden"
      :class="entry.direction === 'in' ? 'border-violet-300 dark:border-violet-800' : 'border-(--ui-border)'"
    >
      <div
        class="flex items-center gap-2 flex-wrap px-3 py-1.5 border-b"
        :class="entry.direction === 'in'
          ? 'bg-violet-50 dark:bg-violet-950/40 border-violet-200 dark:border-violet-900'
          : 'bg-(--ui-primary)/10 dark:bg-(--ui-primary)/15 border-(--ui-border)'"
      >
        <span class="text-sm font-medium text-(--ui-text-highlighted) truncate">{{ entry.authorName }}</span>
        <span
          v-if="entry.kind === 'resolution'"
          class="inline-flex items-center gap-1 text-xs font-medium text-(--ui-success)"
        >
          <UIcon
            name="i-lucide-circle-check-big"
            class="size-3"
          />Marked done
        </span>
        <span class="inline-flex items-center gap-1 text-xs text-(--ui-text-muted)">
          <UIcon
            :name="entry.direction === 'out' ? 'i-lucide-send' : 'i-lucide-reply'"
            class="size-3"
          />{{ via }}
        </span>
        <RelativeTime
          :value="entry.createdAt"
          class="text-xs text-(--ui-text-muted) ms-auto"
        />
      </div>
      <RecordsFieldsRichTextField
        v-if="entry.markdown !== null"
        :model-value="entry.markdown"
        :images="entry.images"
        readonly
        class="px-3 py-2.5 text-sm break-words"
      />
      <p
        v-else
        class="px-3 py-2.5 text-sm whitespace-pre-wrap break-words text-(--ui-text)"
      >
        {{ entry.body }}
      </p>
    </div>
  </div>
</template>
