// Nitro hooks the tenancy layer emits on top of the ones core declares
// (core's server/types.d.ts). Handlers are best-effort, as there.

interface TenancyHookMap {
  // An org's name or slug changed (after the write committed).
  'org.updated': (p: {
    orgId: string
    name: string
    slug: string
    previousName: string
    previousSlug: string
  }) => void | Promise<void>
}

declare module 'nitropack/types' {
  interface NitroRuntimeHooks extends TenancyHookMap {}
}

declare module 'nitropack' {
  interface NitroRuntimeHooks extends TenancyHookMap {}
}

declare module 'nitropack/runtime' {
  interface NitroRuntimeHooks extends TenancyHookMap {}
}

export {}
