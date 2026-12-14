<script setup lang="ts">
// Money editor: an amount and its currency, reported as they change and
// committed together on blur or Enter. Clearing the amount commits null. A
// field limited to some currencies offers only those.
import type { RecordsFieldSetting } from '#records/client'
import type { DevMoney } from '../shared'

const props = defineProps<{
  field: RecordsFieldSetting
  modelValue: unknown
  disabled?: boolean
}>()

const emit = defineEmits<{
  'update:modelValue': [value: DevMoney | null]
  'commit': [value: DevMoney | null]
}>()

const currencies = computed(() => {
  const list = props.field.settings?.currencies
  return Array.isArray(list) ? list.map(String) : null
})

const current = computed(() => {
  const v = props.modelValue as Partial<DevMoney> | null
  return typeof v?.amount === 'number' && typeof v.currency === 'string' ? v as DevMoney : null
})

// The number input's text, so a value counts while it's still being typed.
const amountText = ref(current.value ? String(current.value.amount) : '')
const currency = ref(current.value?.currency ?? currencies.value?.[0] ?? 'USD')
watch(current, (v) => {
  if (JSON.stringify(v) === JSON.stringify(draft())) return
  amountText.value = v ? String(v.amount) : ''
  if (v) currency.value = v.currency
})

function draft(): DevMoney | null {
  const amount = String(amountText.value).trim() === '' ? NaN : Number(amountText.value)
  return Number.isFinite(amount) ? { amount, currency: currency.value.trim().toUpperCase() } : null
}

watch([amountText, currency], () => {
  const next = draft()
  if (JSON.stringify(next) !== JSON.stringify(current.value)) emit('update:modelValue', next)
})

function commit() {
  const next = draft()
  if (JSON.stringify(next) === JSON.stringify(current.value)) return
  emit('commit', next)
}
</script>

<template>
  <div class="flex gap-2 w-full sm:max-w-xs">
    <UInput
      v-model="amountText"
      type="number"
      step="any"
      inputmode="decimal"
      :disabled="disabled"
      class="flex-1 min-w-0"
      @blur="commit"
      @keydown.enter="commit"
    />
    <USelect
      v-if="currencies"
      v-model="currency"
      :items="currencies"
      :disabled="disabled"
      class="w-24"
      @update:model-value="commit"
    />
    <UInput
      v-else
      v-model="currency"
      maxlength="3"
      :disabled="disabled"
      class="w-20 uppercase"
      @blur="commit"
      @keydown.enter="commit"
    />
  </div>
</template>
