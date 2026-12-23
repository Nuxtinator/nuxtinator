// Requests that only read can hold the settings every record check reads
// (type and field definitions, which apps are on): each is then loaded once
// per transaction rather than once per check. Held per transaction, so
// nothing is shared between orgs or requests.

import type { DbClient } from '#core/server/utils/settings'

const holds = new WeakMap<DbClient, Map<string, Promise<unknown>>>()

/** Holds record settings for the rest of `tx`. Only for work that changes none of them: a later change wouldn't show. */
export function holdRecordsSettings(tx: DbClient): void {
  if (!holds.has(tx)) holds.set(tx, new Map())
}

export function recordsSettingsHeld(tx: DbClient): boolean {
  return holds.has(tx)
}

/** `load()`, or its first result under `key` while `tx` holds record settings. */
export function heldRecordsSetting<T>(tx: DbClient, key: string, load: () => Promise<T>): Promise<T> {
  const held = holds.get(tx)
  if (!held) return load()
  let hit = held.get(key) as Promise<T> | undefined
  if (!hit) {
    hit = load()
    held.set(key, hit)
  }
  return hit
}
