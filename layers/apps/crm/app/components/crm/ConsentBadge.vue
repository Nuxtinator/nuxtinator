<script setup lang="ts">
// Consent summary for one channel: one "Consents" badge with the number of
// purposes opted in (hidden purposes left out), green when any is, gray
// otherwise. An active delivery suppression strikes it through. The tooltip
// says each purpose's state in words.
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

const optedIn = computed(() => shown.value.filter(p => p.optIn).length)
</script>

<template>
  <UTooltip :text="tooltip">
    <UBadge
      :color="optedIn > 0 ? 'success' : 'neutral'"
      variant="subtle"
      size="sm"
      class="whitespace-nowrap"
      :class="suppressed ? 'line-through' : undefined"
    >
      Consents
      <span class="tabular-nums font-semibold">{{ optedIn }}</span>
    </UBadge>
  </UTooltip>
</template>
