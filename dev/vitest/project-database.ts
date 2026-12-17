// First global setup of every project: copies the test database into
// go_saas_test_<project> and points TEST_DATABASE_URL / TEST_APP_DATABASE_URL
// at the copy for the project's setup, server and tests. Projects run side by
// side, and host-wide rows (the env mail account, app statuses, rate-limit
// counts) would otherwise be shared between their servers.
import postgres from 'postgres'
import type { TestProject } from 'vitest/node'

declare module 'vitest' {
  interface ProvidedContext {
    testDatabaseUrl: string
    testAppDatabaseUrl: string
  }
}

function withDatabase(url: string, name: string): string {
  const u = new URL(url)
  u.pathname = `/${name}`
  return u.toString()
}

export async function setup(project: TestProject) {
  const templateUrl = process.env.TEST_TEMPLATE_DATABASE_URL
  const templateAppUrl = process.env.TEST_TEMPLATE_APP_DATABASE_URL
  if (!templateUrl || !templateAppUrl) return

  const template = new URL(templateUrl).pathname.slice(1)
  const name = `${template}_${project.name.replace(/[^a-z0-9]/gi, '_').toLowerCase()}`
  const server = postgres(withDatabase(templateUrl, 'postgres'), { max: 1, onnotice: () => {} })
  try {
    await server.unsafe(`DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`)
    await server.unsafe(`CREATE DATABASE "${name}" TEMPLATE "${template}"`)
  } catch (err) {
    throw new Error(`Could not create the test database ${name} from ${template}: ${(err as Error).message}. host_admin needs CREATEDB (scripts/setup-test-db.sh), and nothing else may be connected to ${template}.`, { cause: err })
  } finally {
    await server.end()
  }

  const url = withDatabase(templateUrl, name)
  const copy = postgres(url, { max: 1, onnotice: () => {} })
  try {
    // Host app-status overrides left in the template would hide each app's declared default.
    const [row] = await copy<{ exists: boolean }[]>`SELECT to_regclass('public.apps') IS NOT NULL AS exists`
    if (row?.exists) await copy`UPDATE apps SET status = NULL WHERE status IS NOT NULL`
  } finally {
    await copy.end()
  }

  process.env.TEST_DATABASE_URL = url
  process.env.TEST_APP_DATABASE_URL = withDatabase(templateAppUrl, name)
  project.provide('testDatabaseUrl', process.env.TEST_DATABASE_URL)
  project.provide('testAppDatabaseUrl', process.env.TEST_APP_DATABASE_URL)
}
