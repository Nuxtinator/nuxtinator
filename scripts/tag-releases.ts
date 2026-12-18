// Tags each layer whose package.json version changed between two commits
// (@nuxtinator/<id>@<version> on the later one). Run on pushes to master by
// .github/workflows/tag-releases.yml.
//
//   bun run scripts/tag-releases.ts <before-sha> <after-sha> [--dry-run]

import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'

const [, , before, after] = process.argv
const dryRun = process.argv.includes('--dry-run')
if (!before || !after) {
  console.error('Usage: bun run scripts/tag-releases.ts <before-sha> <after-sha> [--dry-run]')
  process.exit(1)
}

const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim()

interface Pkg { name: string, version?: string, nuxtinator?: { requires?: Record<string, string> } }

const root = JSON.parse(readFileSync('package.json', 'utf8'))
const paths: string[] = (root.workspaces ?? []).filter((w: string) => w.startsWith('layers/'))
const pkgAt = (sha: string, path: string): Pkg | null => {
  try {
    return JSON.parse(git('show', `${sha}:${path}/package.json`))
  } catch {
    return null
  }
}

const remoteTags = new Set(git('ls-remote', '--tags', '--refs', 'origin').split('\n').map(l => l.split('refs/tags/')[1]).filter(Boolean))

const noBefore = /^0+$/.test(before)

const releases: Array<{ pkg: Pkg, tag: string }> = []
for (const path of paths) {
  const now = pkgAt(after, path)
  if (!now?.version) continue
  const was = noBefore ? null : pkgAt(before, path)
  if (was?.version === now.version) continue
  const tag = `${now.name}@${now.version}`
  if (remoteTags.has(tag)) continue
  releases.push({ pkg: now, tag })
}

if (!releases.length) {
  console.log('No layer versions changed; nothing to tag.')
  process.exit(0)
}

const monorepoNames = new Set(paths.map(p => pkgAt(after, p)?.name).filter(Boolean))
const tagged = new Set([...remoteTags, ...releases.map(r => r.tag)])
const releasedVersions = (name: string) =>
  [...tagged].filter(t => t.startsWith(`${name}@`)).map(t => t.slice(name.length + 1))

// As in `bun run release`: no tag while a required monorepo layer has no release in range.
let failed = false
for (const { pkg, tag } of releases) {
  const unmet = Object.entries(pkg.nuxtinator?.requires ?? {})
    .filter(([dep]) => monorepoNames.has(dep))
    .filter(([dep, range]) => !releasedVersions(dep).some((v) => {
      try {
        return Bun.semver.satisfies(v, range)
      } catch {
        return false
      }
    }))
    .map(([dep, range]) => `${dep} ${range}`)
  if (unmet.length) {
    console.error(`Not tagging ${tag}: it requires layers with no release in range — release them first:\n  ${unmet.join('\n  ')}`)
    failed = true
    continue
  }
  if (dryRun) {
    console.log(`Would tag ${tag} on ${after}`)
    continue
  }
  git('tag', '-a', tag, '-m', tag, after)
  git('push', 'origin', `refs/tags/${tag}`)
  console.log(`Tagged ${tag} on ${after}`)
}

process.exit(failed ? 1 : 0)
