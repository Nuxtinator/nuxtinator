import { addPlugin, addServerPlugin, defineNuxtModule } from '@nuxt/kit'
import { fileURLToPath } from 'node:url'

// Registers the money field kind (records-money/) when the records layer is
// loaded. It lives outside `app/` and `server/` so hosts without records never
// compile or typecheck its `#records` imports; with records it joins both
// tsconfigs.
export default defineNuxtModule({
  meta: { name: 'dev/records-money' },
  setup(_, nuxt) {
    if (!nuxt.options.alias['#records']) return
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
