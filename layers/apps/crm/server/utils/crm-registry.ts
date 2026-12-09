// In-process crm registries — the code-owned side of the channel-type and
// consent-purpose catalogs. Same idiom as core's permissions registry:
// module-level maps fed by each layer's Nitro plugin at boot; registering the
// same key again overwrites, so repeated plugin runs stay idempotent. Record
// types themselves register with the records kernel (`registerRecordType`
// from #records/server).

import type { ChannelValueFormat } from '../database/schema.d'

// --- Channel types ---------------------------------------------------------

export interface CrmChannelTypeEntry {
  typeKey: string
  label: string
  icon?: string
  valueFormat: ChannelValueFormat
}

const _channelTypes = new Map<string, CrmChannelTypeEntry>()

export function registerCrmChannelType(entry: CrmChannelTypeEntry): void {
  _channelTypes.set(entry.typeKey, entry)
}

export function getRegisteredChannelTypes(): CrmChannelTypeEntry[] {
  return [..._channelTypes.values()]
}

// --- Consent purposes ------------------------------------------------------

export interface CrmConsentPurposeMeta {
  title: string
  description?: string
  // Left out of the purposes staff and assistants are offered; consent for it
  // can still be recorded and still shows in history.
  hidden?: boolean
  // Mail streams whose unsubscribes revoke this purpose.
  mailStreams?: string[]
}

const _consentPurposes = new Map<string, CrmConsentPurposeMeta>()
const _purposeOverrides = new Map<string, Partial<CrmConsentPurposeMeta>>()
const _removedPurposes = new Set<string>()

export function registerCrmConsentPurpose(key: string, meta: CrmConsentPurposeMeta): void {
  _consentPurposes.set(key, meta)
}

// configureCrmConsentPurpose and unregisterCrmConsentPurpose are applied
// whenever the registry is read, so a host's plugin works whether it runs
// before or after the layer's registerCrmConsentPurpose.
export function configureCrmConsentPurpose(key: string, overrides: Partial<CrmConsentPurposeMeta>): void {
  const defined = Object.fromEntries(Object.entries(overrides).filter(([, v]) => v !== undefined))
  _purposeOverrides.set(key, { ..._purposeOverrides.get(key), ...defined })
}

export function unregisterCrmConsentPurpose(key: string): void {
  _removedPurposes.add(key)
}

function purposeEntries(): Array<[string, CrmConsentPurposeMeta]> {
  return [..._consentPurposes.entries()]
    .filter(([key]) => !_removedPurposes.has(key))
    .map(([key, meta]) => [key, { ...meta, ..._purposeOverrides.get(key) }])
}

export function isRegisteredConsentPurpose(key: string): boolean {
  return _consentPurposes.has(key) && !_removedPurposes.has(key)
}

export function getRegisteredConsentPurposes(): Array<{ key: string } & CrmConsentPurposeMeta> {
  return purposeEntries().map(([key, meta]) => ({ key, ...meta }))
}

// The purposes a mail provider's unsubscribe on `stream` revokes: those that
// list the stream, else `marketing` while it is registered.
export function consentPurposesForUnsubscribe(stream: string | null): string[] {
  const claimed = stream
    ? purposeEntries().filter(([, m]) => m.mailStreams?.includes(stream)).map(([key]) => key)
    : []
  if (claimed.length) return claimed
  return isRegisteredConsentPurpose('marketing') ? ['marketing'] : []
}

export function __resetCrmRegistriesForTests(): void {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('__resetCrmRegistriesForTests is not callable in production')
  }
  _channelTypes.clear()
  _consentPurposes.clear()
  _purposeOverrides.clear()
  _removedPurposes.clear()
}
