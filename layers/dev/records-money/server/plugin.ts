import { z } from 'zod'
import { registerRecordsFieldKind } from '#records'
import { registerRecordsFieldKindServer } from '#records/server'
import { DEV_MONEY_KIND, type DevMoney } from '../shared'

const CURRENCY = z.string().regex(/^[A-Z]{3}$/, 'expected an ISO 4217 code such as USD')

// A field's settings may limit the currencies it takes.
const Settings = z.object({ currencies: z.array(CURRENCY).min(1).max(20).optional() }).strict()

export default defineNitroPlugin(() => {
  registerRecordsFieldKind(DEV_MONEY_KIND)
  registerRecordsFieldKindServer({
    kind: DEV_MONEY_KIND.key,
    schema: z.object({ amount: z.number().finite(), currency: CURRENCY }).strict(),
    check: (value, settings) => {
      const allowed = Settings.safeParse(settings).data?.currencies
      const { currency } = value as DevMoney
      return allowed && !allowed.includes(currency) ? `${currency} isn't one of ${allowed.join(', ')}` : null
    },
    validateSettings: settings =>
      Settings.safeParse(settings).success ? null : 'currencies must be a list of ISO 4217 codes'
  })
})
