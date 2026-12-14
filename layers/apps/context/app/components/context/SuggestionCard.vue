<script setup lang="ts">
import { CONTEXT_SUGGESTION_STATUSES, type SuggestionItem } from '../../utils/suggestion-status'

const props = defineProps<{
  suggestion: SuggestionItem
  portfolioSlug: string
  canReview: boolean
  isAuthor: boolean
  busy: boolean
}>()
const emit = defineEmits<{ approve: [content?: string], reject: [], withdraw: [], editing: [boolean] }>()

const pending = computed(() => props.suggestion.status === 'pending')
const status = computed(() => CONTEXT_SUGGESTION_STATUSES[props.suggestion.status])

// A pending suggestion shows what approving does to the current content: the
// proposal, or for a stale one the merge with changes made since. A stale one
// can also show the change as suggested, against what it was written against.
// A decided one always shows the change as suggested.
const compareWith = ref<'current' | 'base'>('current')
const vsCurrent = computed(() => pending.value && compareWith.value === 'current')
const before = computed(() => vsCurrent.value
  ? props.suggestion.current_content
  : props.suggestion.base_content)
const after = computed(() => vsCurrent.value
  ? props.suggestion.merged_content ?? props.suggestion.proposed_content
  : props.suggestion.proposed_content)
const conflicted = computed(() => pending.value && props.suggestion.conflicts > 0)
const otherPending = computed(() => pending.value ? props.suggestion.other_pending : [])

// A reviewer can edit the proposed content and approve the edited version.
const editing = ref(false)
const draft = ref('')
function startEdit() {
  draft.value = props.suggestion.merged_content ?? props.suggestion.proposed_content
  editing.value = true
}
watch(pending, (p) => { if (!p) editing.value = false })
watch(editing, e => emit('editing', e))
</script>

<template>
  <div class="border border-(--ui-border) rounded-lg overflow-hidden" :class="{ 'opacity-70': !pending }">
    <div class="px-3 py-2 bg-(--ui-bg-elevated) border-b border-(--ui-border) flex flex-wrap items-center gap-2">
      <NuxtLink
        v-if="suggestion.section_exists"
        :to="`/context/${portfolioSlug}/sections/${suggestion.section_key}`"
        class="font-medium text-sm hover:underline"
      >
        {{ suggestion.section_title }}
      </NuxtLink>
      <span v-else class="font-medium text-sm">{{ suggestion.section_title }}</span>
      <UBadge :color="status.color" :icon="status.icon" variant="subtle" size="sm">
        {{ status.label }}
      </UBadge>
      <span class="flex-1" />
      <div v-if="pending && suggestion.stale" class="flex items-center gap-1">
        <UButton
          size="xs"
          :variant="compareWith === 'current' ? 'soft' : 'ghost'"
          color="neutral"
          @click="compareWith = 'current'"
        >
          vs current
        </UButton>
        <UButton
          size="xs"
          :variant="compareWith === 'base' ? 'soft' : 'ghost'"
          color="neutral"
          @click="compareWith = 'base'"
        >
          vs original
        </UButton>
      </div>
    </div>

    <UAlert
      v-if="pending && !suggestion.section_exists"
      color="error"
      variant="subtle"
      icon="i-lucide-circle-alert"
      class="rounded-none"
      description="This section was removed from the portfolio, so the suggestion can't be approved."
    />
    <UAlert
      v-else-if="conflicted"
      color="error"
      variant="subtle"
      icon="i-lucide-git-merge"
      class="rounded-none"
      :description="`The section changed after this was suggested, and ${suggestion.conflicts === 1 ? 'one change overlaps' : `${suggestion.conflicts} changes overlap`}. Edit the suggestion and keep the wording you want between the <<<<<<< and >>>>>>> lines before approving.`"
    />
    <UAlert
      v-else-if="pending && suggestion.stale"
      color="warning"
      variant="subtle"
      icon="i-lucide-git-merge"
      class="rounded-none"
      description="The section changed after this was suggested. Approving merges this suggestion with those changes; both are kept."
    />
    <div
      v-if="otherPending.length"
      class="px-3 py-2 border-b border-(--ui-border) text-xs text-(--ui-text-muted) flex flex-wrap items-center gap-x-3 gap-y-1"
    >
      <span class="flex items-center gap-1">
        Also pending on this section
        <InfoTip text="Approve them one after another. Each approval merges with the changes already made; only changes to the same lines need resolving." />
      </span>
      <UTooltip v-for="o in otherPending" :key="o.set_id" :text="o.author_name ?? 'Unknown'">
        <NuxtLink :to="`/context/suggestions/${o.set_id}`" class="flex items-center gap-1.5 hover:text-(--ui-text)">
          <UAvatar size="2xs" v-bind="userAvatarProps({ id: o.author_id, name: o.author_name })" />
          <RelativeTime :value="o.created_at" hover-only />
        </NuxtLink>
      </UTooltip>
    </div>

    <ContextSuggestionEditor
      v-if="editing"
      v-model="draft"
      :before="before"
      :label="`Edit suggestion for ${suggestion.section_title}`"
    />
    <div v-else class="max-h-[32rem] overflow-auto px-3 py-2 text-sm">
      <ContextTextDiff :before="before" :after="after" />
    </div>

    <div
      v-if="!pending && (suggestion.decided_at || suggestion.review_note)"
      class="px-3 py-2 border-t border-(--ui-border) text-xs text-(--ui-text-muted)"
    >
      <span v-if="suggestion.decided_at">
        {{ status.label }}
        <template v-if="suggestion.decided_by_name"> by {{ suggestion.decided_by_name }}</template>
        · {{ new Date(suggestion.decided_at).toLocaleString() }}
      </span>
      <p v-if="suggestion.review_note" class="mt-1 text-(--ui-text) whitespace-pre-wrap">
        {{ suggestion.review_note }}
      </p>
    </div>

    <div
      v-if="pending && (canReview || isAuthor)"
      class="px-3 py-2 border-t border-(--ui-border) bg-(--ui-bg-elevated) flex items-center gap-2"
    >
      <template v-if="canReview && editing">
        <UButton
          size="xs"
          color="success"
          icon="i-lucide-check"
          :disabled="busy || !suggestion.section_exists"
          @click="emit('approve', draft)"
        >
          Approve with edits
        </UButton>
        <UButton size="xs" color="neutral" variant="ghost" :disabled="busy" @click="editing = false">
          Cancel
        </UButton>
      </template>
      <template v-else-if="canReview">
        <UButton
          size="xs"
          color="success"
          icon="i-lucide-check"
          :disabled="busy || !suggestion.section_exists || conflicted"
          @click="emit('approve')"
        >
          Approve
        </UButton>
        <UButton
          size="xs"
          color="neutral"
          variant="soft"
          icon="i-lucide-pencil"
          :disabled="busy || !suggestion.section_exists"
          @click="startEdit"
        >
          Edit
        </UButton>
        <UButton size="xs" color="error" variant="soft" icon="i-lucide-x" :disabled="busy" @click="emit('reject')">
          Reject
        </UButton>
      </template>
      <span class="flex-1" />
      <UButton
        v-if="isAuthor"
        size="xs"
        color="neutral"
        variant="ghost"
        icon="i-lucide-undo-2"
        :disabled="busy"
        @click="emit('withdraw')"
      >
        Withdraw
      </UButton>
    </div>
  </div>
</template>
