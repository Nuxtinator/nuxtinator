import { addPlugin, addServerPlugin, defineNuxtModule, useLogger } from '@nuxt/kit'
import { existsSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

// Registers the money field kind (records-money/) when the records layer is
// loaded and has the field-kind registry, and skips it with a warning on an
// older records release. It lives outside `app/` and `server/` so
// hosts without records never compile or typecheck its `#records` imports;
// with records it joins both tsconfigs.
export default defineNuxtModule({
  meta: { name: 'dev/records-money' },
  setup(_, nuxt) {
    const manifest = nuxt.options.alias['#records']
    if (!manifest) return
    if (!existsSync(resolve(dirname(manifest), '../../client/registered-kinds.ts'))) {
      useLogger('dev/records-money').warn('The loaded records layer predates registered field kinds; the money kind is off.')
      return
    }
    const dir = fileURLToPath(new URL('../records-money', import.meta.url))
    addPlugin({ src: `${dir}/app/plugin.ts`, mode: 'client' })
    addServerPlugin(`${dir}/server/plugin.ts`)
    nuxt.hook('prepare:types', ({ tsConfig }) => {
      tsConfig.include = [...(tsConfig.include ?? []), `${dir}/shared.ts`, `${dir}/app/**/*`]
    })
    nuxt.hook('nitro:config', (config) => {
      config.typescript ??= {}
      config.typescript.tsConfig ??= {}
      config.typescript.tsConfig.include = [...(config.typescript.tsConfig.include ?? []), `${dir}/shared.ts`, `${dir}/server/**/*`]
    })
  }
})
