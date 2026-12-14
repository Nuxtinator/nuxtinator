// Dev tooling layer. Holds UI sandboxes, demo pages, and utilities that
// shouldn't ship to production. Comment out from `extends:` for prod builds.
import { fileURLToPath } from 'node:url'

export default defineNuxtConfig({
  modules: [
    fileURLToPath(new URL('./modules/records-money.ts', import.meta.url))
  ],

  i18n: {
    locales: [
      { code: 'en', file: 'en.json' },
      { code: 'fr', language: 'fr', name: 'Français', file: 'fr.json' }
    ]
  }
})
