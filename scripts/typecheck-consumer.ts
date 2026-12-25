// Typecheck the layers the way a host sees them: a throwaway copy of prod/ with
// every layer from dev/layers.ts copied into _layers/, dependencies installed
// without a lockfile so they are the versions a new host gets today.
//
//   bun run typecheck:consumer                     both variants, from the working tree
//   bun run typecheck:consumer --variant single    one variant: multi (with tenancy) or single (without)
//   bun run typecheck:consumer --ref HEAD          what is committed at a ref
//   bun run typecheck:consumer --keep              leave the hosts on disk

import { spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { loadRoster, loadWorkspaces, readJson } from './catalog.ts'

const VARIANTS: Record<string, string[]> = { multi: [], single: ['tenancy'] }

const repoRoot = fileURLToPath(new URL('..', import.meta.url))
const { values: args } = parseArgs({
  options: {
    variant: { type: 'string' },
    ref: { type: 'string' },
    keep: { type: 'boolean', default: false }
  }
})
if (args.variant && !VARIANTS[args.variant]) {
  console.error(`Unknown variant "${args.variant}". Known: ${Object.keys(VARIANTS).join(', ')}`)
  process.exit(1)
}

// The host's own settings must not leak in: NUXTINATOR_<ID>_PATH would swap a layer for a checkout.
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('NUXTINATOR_')))
env.NUXT_TELEMETRY_DISABLED = '1'

function run(cmd: string, argv: string[], cwd: string): Promise<{ code: number, output: string }> {
  return new Promise((resolve, reject) => {
    const proc = spawn(cmd, argv, { cwd, env })
    let output = ''
    proc.stdout.on('data', d => output += d)
    proc.stderr.on('data', d => output += d)
    proc.on('error', reject)
    proc.on('close', code => resolve({ code: code ?? 1, output }))
  })
}

async function mustRun(cmd: string, argv: string[], cwd: string): Promise<void> {
  const { code, output } = await run(cmd, argv, cwd)
  if (code !== 0) throw new Error(`${cmd} ${argv.join(' ')} failed:\n${output}`)
}

// Copies a tracked directory, from `ref` or (with new, not ignored files) from the working tree.
async function copyDir(dir: string, dest: string): Promise<void> {
  mkdirSync(dest, { recursive: true })
  const list = args.ref
    ? 'git archive "$REF" .'
    : 'git ls-files -z -co --exclude-standard . | while IFS= read -r -d "" f; do [ -f "$f" ] && printf "%s\\0" "$f"; done | tar -cf - --null -T -'
  await mustRun('bash', ['-c', `set -o pipefail; REF="$1"; DEST="$2"; { ${list}; } | tar -xf - -C "$DEST"`, 'copy', args.ref ?? '', dest], dir)
}

async function buildHost(host: string, without: string[]): Promise<void> {
  const root = readJson(join(repoRoot, 'package.json'))
  const workspaces = loadWorkspaces(repoRoot, root.workspaces as string[])
  const roster = (await loadRoster(join(repoRoot, 'dev/layers.ts'))).filter(l => !without.includes(l.id))

  await copyDir(join(repoRoot, 'prod'), host)
  const entries = []
  for (const { id, pkg } of roster) {
    const layer = workspaces.get(pkg)
    if (!layer) throw new Error(`${pkg} is in dev/layers.ts but not in the root package.json workspaces.`)
    const dest = join(host, '_layers', id)
    await copyDir(layer.dir, dest)
    entries.push({ id, pkg, repo: 'Nuxtinator/nuxtinator', subdir: relative(repoRoot, layer.dir) })

    // Layers here may need versions that aren't released yet, which stops a host's
    // build. `bun run release` checks those requirements against the pushed tags.
    const pkgPath = join(dest, 'package.json')
    const json = JSON.parse(readFileSync(pkgPath, 'utf8'))
    delete json.nuxtinator
    writeFileSync(pkgPath, JSON.stringify(json, null, 2))
  }
  writeFileSync(join(host, 'layers.ts'), `import type { LayerSpec } from './scripts/lib/resolve'\n\nexport const LAYERS: readonly LayerSpec[] = ${JSON.stringify(entries, null, 2)}\n`)
  await mustRun('bun', ['install'], host)
}

const tmp = realpathSync(mkdtempSync(join(tmpdir(), 'nuxtinator-consumer-')))
const cleanUp = () => {
  if (!args.keep) rmSync(tmp, { recursive: true, force: true })
}
process.on('SIGINT', () => {
  cleanUp()
  process.exit(130)
})

let failed = false
try {
  const names = args.variant ? [args.variant] : Object.keys(VARIANTS)
  for (const name of names) await buildHost(join(tmp, name), VARIANTS[name]!)
  await Promise.all(names.map(async (name) => {
    const { code, output } = await run('bun', ['run', 'typecheck'], join(tmp, name))
    if (code === 0) {
      console.log(`✓ ${name}: no type errors`)
      return
    }
    failed = true
    const errors = new Set(output.split('\n').filter(l => l.includes('error TS')).map(l => l.split(' error TS')[0])).size
    console.error(`✗ ${name}: ${errors ? `${errors} type error${errors === 1 ? '' : 's'}` : 'typecheck could not run'}\n${output}`)
  }))
} catch (err) {
  failed = true
  console.error(err instanceof Error ? err.message : err)
} finally {
  if (args.keep) console.log(`Hosts kept in ${tmp}`)
  cleanUp()
}
process.exit(failed ? 1 : 0)
