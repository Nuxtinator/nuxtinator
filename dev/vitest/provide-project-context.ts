// Runs after each project's own global setup. Vitest runs every project's
// global setup in one process before any test, so the NUXT_TEST_CONTEXT that
// exposeContextToEnv() writes would otherwise end up as the last project's.
// This hands the project's own context to its tests and clears the variable.
import type { TestProject } from 'vitest/node'

declare module 'vitest' {
  interface ProvidedContext {
    nuxtTestContext: string | null
  }
}

export function setup(project: TestProject) {
  project.provide('nuxtTestContext', process.env.NUXT_TEST_CONTEXT ?? null)
  delete process.env.NUXT_TEST_CONTEXT
}
