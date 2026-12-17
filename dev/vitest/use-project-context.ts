// Points @nuxt/test-utils' $fetch/url at this project's own server, and the
// database helpers at this project's own database.
import { inject } from 'vitest'
import type {} from './provide-project-context'
import type {} from './project-database'

const context = inject('nuxtTestContext')
if (context) process.env.NUXT_TEST_CONTEXT = context
else delete process.env.NUXT_TEST_CONTEXT

const databaseUrl = inject('testDatabaseUrl')
const appDatabaseUrl = inject('testAppDatabaseUrl')
if (databaseUrl && appDatabaseUrl) {
  process.env.TEST_DATABASE_URL = process.env.DATABASE_URL = databaseUrl
  process.env.TEST_APP_DATABASE_URL = process.env.APP_DATABASE_URL = appDatabaseUrl
}
