// The consent-purpose registry a host shapes from its own Nitro plugin:
// which purposes a mail provider's unsubscribe revokes, and removing or
// hiding the layer's default purposes.
import { describe, it, expect, beforeEach } from 'vitest'
import {
  __resetCrmRegistriesForTests,
  configureCrmConsentPurpose,
  consentPurposesForUnsubscribe,
  getRegisteredConsentPurposes,
  isRegisteredConsentPurpose,
  registerCrmConsentPurpose,
  unregisterCrmConsentPurpose
} from '../../server/utils/crm-registry'

beforeEach(() => {
  __resetCrmRegistriesForTests()
  registerCrmConsentPurpose('marketing', { title: 'Marketing' })
  registerCrmConsentPurpose('transactional', { title: 'Transactional' })
})

describe('consentPurposesForUnsubscribe', () => {
  it('revokes marketing when no purpose claims the stream', () => {
    expect(consentPurposesForUnsubscribe('news')).toEqual(['marketing'])
    expect(consentPurposesForUnsubscribe(null)).toEqual(['marketing'])
  })

  it('revokes every purpose that lists the stream, and not marketing', () => {
    registerCrmConsentPurpose('news', { title: 'News', mailStreams: ['news'] })
    registerCrmConsentPurpose('digest', { title: 'Digest', mailStreams: ['news', 'digest'] })
    expect(consentPurposesForUnsubscribe('news')).toEqual(['news', 'digest'])
    expect(consentPurposesForUnsubscribe('digest')).toEqual(['digest'])
    expect(consentPurposesForUnsubscribe('other')).toEqual(['marketing'])
  })

  it('revokes nothing for an unclaimed stream once marketing is unregistered', () => {
    unregisterCrmConsentPurpose('marketing')
    expect(consentPurposesForUnsubscribe('news')).toEqual([])
    expect(consentPurposesForUnsubscribe(null)).toEqual([])
  })
})

describe('removing and hiding default purposes', () => {
  it('unregisters a purpose', () => {
    unregisterCrmConsentPurpose('transactional')
    expect(isRegisteredConsentPurpose('transactional')).toBe(false)
    expect(getRegisteredConsentPurposes().map(p => p.key)).toEqual(['marketing'])
  })

  it('hides a purpose, which stays registered and still revoked on unsubscribe', () => {
    configureCrmConsentPurpose('marketing', { hidden: true })
    expect(isRegisteredConsentPurpose('marketing')).toBe(true)
    expect(getRegisteredConsentPurposes().find(p => p.key === 'marketing')).toMatchObject({ title: 'Marketing', hidden: true })
    expect(consentPurposesForUnsubscribe('news')).toEqual(['marketing'])
  })

  it('applies a host plugin that runs before the layer registers', () => {
    __resetCrmRegistriesForTests()
    unregisterCrmConsentPurpose('transactional')
    configureCrmConsentPurpose('marketing', { hidden: true, mailStreams: ['news'] })
    registerCrmConsentPurpose('marketing', { title: 'Marketing' })
    registerCrmConsentPurpose('transactional', { title: 'Transactional' })
    expect(getRegisteredConsentPurposes()).toEqual([
      { key: 'marketing', title: 'Marketing', hidden: true, mailStreams: ['news'] }
    ])
  })
})
