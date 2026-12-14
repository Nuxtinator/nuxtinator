// A money field kind for the dev host and the records tests: an amount with
// an ISO 4217 currency, sorted and filtered by the amount, and found by its
// currency once a field is made searchable.
import type { RecordsFieldKindDef } from '#records'

export interface DevMoney {
  amount: number
  currency: string
}

declare module '#records' {
  interface RecordsFieldKindRegistry {
    'dev.money': DevMoney
  }
}

function isMoney(value: unknown): value is DevMoney {
  const v = value as Partial<DevMoney> | null
  return typeof v?.amount === 'number' && typeof v.currency === 'string'
}

export const DEV_MONEY_KIND: RecordsFieldKindDef = {
  key: 'dev.money',
  label: 'Money',
  icon: 'i-lucide-banknote',
  compare: { path: ['amount'], as: 'number' },
  search: { path: ['currency'] },
  adminCreatable: true,
  format: (value) => {
    if (!isMoney(value)) return JSON.stringify(value)
    try {
      return new Intl.NumberFormat('en', { style: 'currency', currency: value.currency }).format(value.amount)
    } catch {
      return `${value.amount} ${value.currency}`
    }
  }
}
