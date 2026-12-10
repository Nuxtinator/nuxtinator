// Extra ways to confirm identity that layers register, shown in `<ReauthModal />`
// beside the password and linked providers (documentation/layers.md).
import type { H3Event } from 'h3'

export type ReauthStart = { url: string } | { message: string }

export interface ReauthMethod {
  id: string
  label: string
  icon: string
  available: (userId: string) => Promise<boolean>
  start: (event: H3Event, input: { userId: string, redirect: string }) => Promise<ReauthStart>
}

const _methods: ReauthMethod[] = []

export function registerReauthMethod(method: ReauthMethod): void {
  if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(method?.id ?? '')) {
    throw new Error(`Step-up method id "${method?.id}" must be lowercase letters, digits and single hyphens`)
  }
  if (_methods.some(m => m.id === method.id)) return
  _methods.push(method)
}

export function getReauthMethod(id: string): ReauthMethod | undefined {
  return _methods.find(m => m.id === id)
}

export function isReauthMethodAvailable(m: ReauthMethod, userId: string): Promise<boolean> {
  return m.available(userId).catch((err) => {
    console.warn(`[reauth] method ${m.id} availability check failed:`, (err as Error).message)
    return false
  })
}

export async function listReauthMethods(userId: string): Promise<Array<{ id: string, label: string, icon: string }>> {
  const usable = await Promise.all(_methods.map(async m => (await isReauthMethodAvailable(m, userId)) ? m : null))
  return usable.filter((m): m is ReauthMethod => !!m).map(m => ({ id: m.id, label: m.label, icon: m.icon }))
}
