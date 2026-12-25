import { defineNuxtModule } from '@nuxt/kit'
import { existsSync } from 'node:fs'
import path from 'node:path'

// Nuxt's app tsconfig includes everything under the host's root. Keep it off the
// parts of fetched layers that aren't app code: they need the monorepo's dev
// dependencies, or are checked by the server tsconfig through their imports.
const NOT_APP_CODE = ['tests', 'vitest.config.ts', 'seeds', 'scripts', 'mcp']

export default defineNuxtModule({
  meta: { name: 'fetched-layers-typecheck' },
  setup(_, nuxt) {
    const fetchedDir = path.join(nuxt.options.rootDir, '_layers')
    if (!existsSync(fetchedDir)) return
    const tsConfig = nuxt.options.typescript.tsConfig ??= {}
    tsConfig.exclude = [...(tsConfig.exclude ?? []), ...NOT_APP_CODE.map(name => path.join(fetchedDir, '*', name))]
  }
})
