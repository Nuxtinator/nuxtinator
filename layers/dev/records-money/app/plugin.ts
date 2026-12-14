import { registerRecordsFieldKind, registerRecordsFieldKindComponents } from '#records'
import { DEV_MONEY_KIND } from '../shared'
import MoneyInput from './MoneyInput.vue'

export default defineNuxtPlugin(() => {
  registerRecordsFieldKind(DEV_MONEY_KIND)
  registerRecordsFieldKindComponents({ kind: 'dev.money', input: MoneyInput })
})
