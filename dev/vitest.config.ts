// Vitest config — one project per layer. Projects run in parallel by default;
// each project's files run serial (per-test cleanup is reliable, file-level
// parallelism would race). Each layer prefixes its test data so layers
// running in parallel can't collide.
//
// Add new layers by appending another `layerProject(...)` entry.

import { defineConfig } from 'vitest/config'
import { loadEnv } from 'vite'
import { resolve } from 'node:path'

// MUST be set before vitest defaults NODE_ENV to 'test'. The Nuxt/Nitro
// build inlines `process.env.NODE_ENV` into the bundle, and mail defaults to
// the local SMTP catcher (Mailpit) only when it is 'development'. Setting it
// here pins it through the build.
process.env.NODE_ENV = 'development'

const env = loadEnv('test', process.cwd(), '')

// Forward test DB URLs into the test process. The per-layer global-setup
// then promotes them to DATABASE_URL / APP_DATABASE_URL for the spawned Nuxt.
// S3 credentials come along too so tests can assert directly against the
// bucket (e.g. that org offboarding actually removed the objects).
for (const k of ['TEST_DATABASE_URL', 'TEST_APP_DATABASE_URL', 'JWT_SECRET', 'TEST_MAILHOG_URL', 'S3_ENDPOINT', 'S3_REGION', 'S3_ACCESS_KEY_ID', 'S3_SECRET_ACCESS_KEY', 'S3_BUCKET_NAME']) {
  if (env[k]) process.env[k] = env[k]
}
// The database each project's own copy is made from (vitest/project-database.ts).
process.env.TEST_TEMPLATE_DATABASE_URL = process.env.TEST_DATABASE_URL
process.env.TEST_TEMPLATE_APP_DATABASE_URL = process.env.TEST_APP_DATABASE_URL

// The mail kernel reads its env account and secret key from the server's
// runtime environment. Tests send through the local SMTP catcher, so a
// placeholder domain and key are enough when dev/.env has none.
for (const k of ['MAIL_DOMAIN', 'MAILGUN_DOMAIN', 'MAILGUN_API_KEY', 'MAILGUN_HOST', 'MAIL_PROVIDER', 'SMTP_FROM', 'SMTP_FROM_NAME', 'NUXT_SECRET_ENCRYPTION_KEY']) {
  if (env[k]) process.env[k] = env[k]
}
if (!process.env.MAIL_DOMAIN && !process.env.MAILGUN_DOMAIN) process.env.MAIL_DOMAIN = 'mail.test.local'
process.env.NUXT_SECRET_ENCRYPTION_KEY ||= '0'.repeat(63) + '1'

interface LayerProject {
  resolve?: { alias: Record<string, string> }
  test: {
    name: string
    include: string[]
    exclude?: string[]
    globalSetup: string[]
    setupFiles: string[]
    fileParallelism: false
    testTimeout: number
    sequence: { hooks: 'list' }
  }
}

// `exclude` holds folders under `root` that another project runs.
function layerProject(name: string, root: string, opts: { exclude?: string[], alias?: Record<string, string> } = {}): LayerProject {
  return {
    ...(opts.alias ? { resolve: { alias: opts.alias } } : {}),
    test: {
      name,
      include: [resolve(__dirname, root, '**/*.test.ts')],
      ...(opts.exclude ? { exclude: ['**/node_modules/**', ...opts.exclude.map(dir => resolve(__dirname, root, dir, '**'))] } : {}),
      globalSetup: [
        resolve(__dirname, 'vitest/project-database.ts'),
        resolve(__dirname, root, 'global-setup.ts'),
        resolve(__dirname, 'vitest/provide-project-context.ts')
      ],
      setupFiles: [resolve(__dirname, 'vitest/use-project-context.ts')],
      fileParallelism: false,
      testTimeout: 60_000,
      sequence: { hooks: 'list' }
    }
  }
}

export default defineConfig({
  // Don't wipe the terminal between runs — kills the test summary in some
  // shells and obscures historical results in scrollback.
  clearScreen: false,
  test: {
    reporters: ['verbose'],
    // Per-layer projects. Projects run in parallel; files within each project
    // are serial (fileParallelism: false above).
    projects: [
      layerProject('mail', '../layers/mail/tests'),
      layerProject('core', '../layers/core/tests', { exclude: ['mail'] }),
      layerProject('core-mail', '../layers/core/tests/mail', { alias: { '#core': resolve(__dirname, '../layers/core') } }),
      layerProject('tenancy', '../layers/tenancy/tests'),
      layerProject('social-auth', '../layers/social-auth/tests'),
      layerProject('messages', '../layers/apps/messages/tests'),
      layerProject('videos', '../layers/apps/videos/tests'),
      layerProject('feedback', '../layers/apps/feedback/tests'),
      layerProject('list-of-100', '../layers/apps/list-of-100/tests'),
      layerProject('files', '../layers/apps/files/tests'),
      layerProject('context', '../layers/apps/context/tests'),
      layerProject('records', '../layers/records/tests', {
        // Subpaths first: Vite matches '#records' as a prefix of '#records/editor'.
        alias: {
          '#records/editor': resolve(__dirname, '../layers/records/editor/color-marks.ts'),
          '#records': resolve(__dirname, '../layers/records/app/utils/records-manifest.ts')
        }
      }),
      layerProject('crm', '../layers/apps/crm/tests'),
      layerProject('inbox', '../layers/apps/inbox/tests'),
      layerProject('helpinator', '../layers/apps/helpinator/tests'),
      layerProject('views', '../layers/apps/views/tests'),
      layerProject('ai', '../layers/ai/tests')
    ]
  }
})
