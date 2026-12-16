// Writes site/index.html from src/template.html, src/layers.ts and each layer's package.json.
// Run from the repo root after releasing a layer: bun site/build.ts
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { GROUPS, LAYERS, type Group, type SiteLayer } from './src/layers'

const ROOT = join(import.meta.dir, '..')
const REPO = 'https://github.com/Nuxtinator/nuxtinator'
const PROMPT = 'Read https://raw.githubusercontent.com/Nuxtinator/nuxtinator/master/README.md and follow its assembly instructions to scaffold a new Nuxt app.'
const LEDE = 'Own a small Nuxt app. Pull sign-in, admin, organizations, email and ready-made apps into it from versioned layers, and bump a version to upgrade.'
const ALWAYS = new Set(['core', 'mail'])
const STACK_ORDER: Group[] = ['apps', 'platform', 'foundation']

const icons = JSON.parse(readFileSync(join(ROOT, 'node_modules/@iconify-json/lucide/icons.json'), 'utf8'))

function icon(name: string): string {
  const id = icons.aliases?.[name]?.parent ?? name
  const body = icons.icons[id]?.body
  if (!body) throw new Error(`Unknown lucide icon: ${name}`)
  return `<svg class="ic" viewBox="0 0 24 24" aria-hidden="true">${body}</svg>`
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

interface Resolved extends SiteLayer { version: string, brings: string[] }

const resolved: Resolved[] = LAYERS.map((l) => {
  const pkg = JSON.parse(readFileSync(join(ROOT, l.dir, 'package.json'), 'utf8'))
  const required = Object.keys(pkg.nuxtinator?.requires ?? {}).map(n => n.replace('@nuxtinator/', ''))
  const brings = [...new Set([...(l.needs ?? []), ...required])].filter(n => !ALWAYS.has(n) && n !== l.id)
  for (const n of brings) if (!LAYERS.some(x => x.id === n)) throw new Error(`${l.id} needs ${n}, which the site does not list`)
  return { ...l, version: pkg.version, brings }
})
const inGroup = (g: Group) => resolved.filter(l => l.group === g)

function level(i: number, cls: string, slab: string, label: string): string {
  return `    <div class="level ${cls}" style="--i:${i}">
      <div class="slot"><div class="slab">${slab}</div></div>
      <div class="label">${label}</div>
    </div>`
}

const host = level(0, 'host', '<b>your app</b>', `<h2>A small Nuxt app you own</h2>
        <p class="tag">host · yours</p>
        <p>Config, branding and the pages only your project has. Everything under it comes from layers.</p>`)

const levels = STACK_ORDER.map((g, n) => {
  const ls = inGroup(g)
  const tiles = ls.map(l => `<a class="tile" href="#layer-${l.id}" data-layer="${l.id}" aria-label="${esc(l.id)}" aria-describedby="pitch-${l.id}">${icon(l.icon)}</a>`).join('')
  const names = ls.map((l, i) => `<span class="nm"><a href="#layer-${l.id}" data-layer="${l.id}">${esc(l.id)}</a>${i < ls.length - 1 ? '<span aria-hidden="true"> ·</span>' : ''}</span>`).join(' ')
  const { title, kind, heading } = GROUPS[g]
  return level(n + 1, g, `<div class="tiles">${tiles}</div>`, `<h2>${heading}</h2>
        <p class="tag">${title.toLowerCase()} · ${kind.toLowerCase()} · ${ls.length}</p>
        <p class="names">${names}</p>`)
})

const catalogue = (['foundation', 'platform', 'apps'] as Group[]).map((g) => {
  const items = inGroup(g).map(l => `        <article class="it" id="layer-${l.id}" data-version="${esc(l.version)}" data-brings="${esc(l.brings.join(', '))}">
          ${icon(l.icon)}
          <div>
            <h4 class="it-name">${esc(l.id)} <span class="ver">${esc(l.version)}</span></h4>
            <p class="it-pitch" id="pitch-${l.id}">${esc(l.pitch)}</p>${l.brings.length ? `\n            <p class="it-needs">Brings ${l.brings.map(esc).join(', ')}</p>` : ''}
          </div>
        </article>`).join('\n')
  return `      <div class="col ${g}">
        <h3 class="col-title">${GROUPS[g].title} · ${GROUPS[g].kind}</h3>
${items}
      </div>`
}).join('\n')

const vars: Record<string, string> = {
  DESCRIPTION: esc(`Nuxtinator: ${LEDE}`),
  LEDE: esc(LEDE),
  REPO,
  PROMPT: esc(PROMPT).replace(/\//g, '/<wbr>'),
  PROMPT_JSON: JSON.stringify(PROMPT),
  COUNT: String(resolved.length),
  STACK: [host, ...levels].join('\n'),
  CATALOGUE: catalogue
}

const html = readFileSync(join(import.meta.dir, 'src/template.html'), 'utf8')
  .replace(/\{\{(\w+)\}\}/g, (m, k) => {
    if (!(k in vars)) throw new Error(`No value for ${m}`)
    return vars[k]!
  })
writeFileSync(join(import.meta.dir, 'index.html'), html)
console.log(`site/index.html: ${resolved.length} layers`)
