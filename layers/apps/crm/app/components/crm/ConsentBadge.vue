<script setup lang="ts">
// Consent summary for one channel: a badge per purpose that has a state,
// labelled with the purpose's title (hidden purposes left out), green for
// opt-in and red for opt-out; one gray "No consent" badge when none has a
// state. An active delivery suppression strikes the badges through. The
// tooltip says each state in words.
import type { CrmConsentPurposeInfo, CrmConsentStateEntry } from '../../composables/useCrmChannels'

const props = defineProps<{
  consents: CrmConsentStateEntry[]
  /** The purpose catalog, for titles, order and hidden flags. */
  purposes: CrmConsentPurposeInfo[]
  suppressed?: boolean
}>()

// In catalog order; a purpose missing from the catalog shows its key, last.
const shown = computed(() => {
  const byKey = new Map(props.purposes.map((p, i) => [p.key, { ...p, index: i }]))
  return props.consents
    .filter(c => !byKey.get(c.purpose)?.hidden)
    .map(c => ({
      key: c.purpose,
      title: byKey.get(c.purpose)?.title || c.purpose,
      optIn: c.status === 'opt_in',
      index: byKey.get(c.purpose)?.index ?? byKey.size
    }))
    .sort((a, b) => a.index - b.index)
})

const tooltip = computed(() => {
  const parts = shown.value.map(p => `${p.title}: ${p.optIn ? 'opted in' : 'opted out'}`)
  if (parts.length === 0) parts.push('No consent captured')
  if (props.suppressed) parts.push('delivery suppressed')
  return parts.join(' · ')
})
</script>

<template>
  <UTooltip :text="tooltip">
    <span class="flex flex-wrap items-center gap-1">
      <UBadge
        v-for="p in shown"
        :key="p.key"
        :color="p.optIn ? 'success' : 'error'"
        variant="subtle"
        size="sm"
        :class="suppressed ? 'line-through' : undefined"
      >
        {{ p.title }}
      </UBadge>
      <UBadge
        v-if="shown.length === 0"
        color="neutral"
        variant="subtle"
        size="sm"
        :class="suppressed ? 'line-through' : undefined"
      >
        No consent
      </UBadge>
    </span>
  </UTooltip>
</template>
