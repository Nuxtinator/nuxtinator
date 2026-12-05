// Boots Nuxt against the test DB and cleans layer-prefixed data on entry +
// exit. Same shape as layers/tenancy/tests/global-setup.ts.
import { createTest, exposeContextToEnv } from '@nuxt/test-utils/e2e'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'
import {
  getHostAdminDb,
  closeTestDatabases,
  cleanupTenancyTestData,
  cleanupCoreTestData,
  cleanupFeedbackTestData,
  clearMailhog
} from './helpers'

const HOST_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '../../../../dev')

const hooks = createTest({
  rootDir: HOST_DIR,
  server: true,
  browser: false,
  env: { NODE_ENV: 'development' },
  nuxtConfig: {
    vite: { define: { 'process.env.NODE_ENV': JSON.stringify('development') } },
    nitro: { replace: { 'process.env.NODE_ENV': JSON.stringify('development') } }
  }
})

// Feedback and Views (the project board) have no catalog default, so they are
// off in a fresh database; the suite turns them on for its orgs and puts the
// host-wide statuses back afterwards.
const APPS = ['feedback', 'views']
let savedStatuses: Array<{ id: string, status: string | null }> = []

export async function setup() {
  if (!process.env.TEST_DATABASE_URL || !process.env.TEST_APP_DATABASE_URL) {
    throw new Error('TEST_DATABASE_URL and TEST_APP_DATABASE_URL must be set in dev/.env. Run scripts/setup-test-db.sh.')
  }
  process.env.DATABASE_URL = process.env.TEST_DATABASE_URL
  process.env.APP_DATABASE_URL = process.env.TEST_APP_DATABASE_URL
  process.env.NODE_ENV = 'development'

  await hooks.beforeAll()
  exposeContextToEnv()

  const sql = getHostAdminDb()
  await cleanupFeedbackTestData(sql)
  await cleanupTenancyTestData(sql)
  await cleanupCoreTestData(sql)
  try { await clearMailhog() } catch { /* optional */ }
  savedStatuses = await sql<{ id: string, status: string | null }[]>`SELECT id, status FROM apps WHERE id IN ${sql(APPS)}`
  await sql`UPDATE apps SET status = 'available' WHERE id IN ${sql(APPS)} AND status IS NULL`
}

export async function teardown() {
  try {
    const sql = getHostAdminDb()
    await cleanupFeedbackTestData(sql)
    for (const row of savedStatuses) {
      await sql`UPDATE apps SET status = ${row.status} WHERE id = ${row.id}`
    }
  } finally {
    await closeTestDatabases()
    await hooks.afterAll()
  }
}
