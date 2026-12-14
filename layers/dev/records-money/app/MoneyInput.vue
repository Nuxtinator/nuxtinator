<script setup lang="ts">
// Money editor: an amount and its currency, committed together on blur or
// Enter. Clearing the amount commits null. A field limited to some
// currencies offers only those.
import type { RecordsFieldSetting } from '#records/client'
import type { DevMoney } from '../shared'

const props = defineProps<{
  field: RecordsFieldSetting
  modelValue: unknown
}>()

const emit = defineEmits<{
  commit: [value: DevMoney | null]
}>()

const currencies = computed(() => {
  const list = props.field.settings?.currencies
  return Array.isArray(list) ? list.map(String) : null
})

const current = computed(() => {
  const v = props.modelValue as Partial<DevMoney> | null
  return typeof v?.amount === 'number' && typeof v.currency === 'string' ? v as DevMoney : null
})

const amount = ref<number | null>(current.value?.amount ?? null)
const currency = ref(current.value?.currency ?? currencies.value?.[0] ?? 'USD')
watch(current, (v) => {
  amount.value = v?.amount ?? null
  if (v) currency.value = v.currency
})

function commit() {
  const code = currency.value.trim().toUpperCase()
  const next = amount.value === null ? null : { amount: amount.value, currency: code }
  if (JSON.stringify(next) === JSON.stringify(current.value)) return
  emit('commit', next)
}

function blurTarget(event: Event) {
  (event.target as HTMLElement).blur()
}
</script>

<template>
  <div class="flex gap-2 w-full sm:max-w-xs">
    <UInputNumber
      v-model="amount"
      :format-options="{ minimumFractionDigits: 0, maximumFractionDigits: 2 }"
      class="flex-1 min-w-0"
      @blur="commit"
      @keydown.enter.prevent="blurTarget"
    />
    <USelect
      v-if="currencies"
      v-model="currency"
      :items="currencies"
      class="w-24"
      @update:model-value="commit"
    />
    <UInput
      v-else
      v-model="currency"
      maxlength="3"
      class="w-20 uppercase"
      @blur="commit"
      @keydown.enter.prevent="blurTarget"
    />
  </div>
</template>
