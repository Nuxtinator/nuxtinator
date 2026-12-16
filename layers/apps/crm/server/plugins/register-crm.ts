import { registerPermissions } from '#core/server/utils/permissions-registry'
import { registerDefaultGrants } from '#core/server/utils/default-grants-registry'
import { registerApp } from '#core/server/utils/app-registry'
import { registerNavItem } from '#core/server/utils/nav-registry'
import { registerUserSetting } from '#core/server/utils/settings-registry'
import { registerRecordType, registerRecordsClosingHook, registerRecordsLinkResolver, registerRecordsPatchGuard, registerRecordsPeopleType, registerRecordsStorageDriver } from '#records/server'
import { CRM_PERMISSIONS, CRM_PERMISSION_META, CRM_DEFAULT_GRANTS } from '../../app/utils/permissions'
import { contactsManifest } from '../../app/utils/manifests/contacts'
import { CRM_CONTACT_FILTERS_KEY, CRM_CONTACT_FILTERS_NAMESPACE, parseCrmContactFilters, type CrmContactFilter } from '../../app/utils/contact-filters'
import { consentPurposesForUnsubscribe, registerCrmChannelType, registerCrmConsentPurpose } from '../utils/crm-registry'
import { channelStorageDriver } from '../utils/channel-storage'
import { revokeConsentClosingHook } from '../utils/consent-on-close'
import { accountLinkPatchGuard } from '../utils/account-link'
import { registerMailEventHandler } from '#core/server/utils/mail'
import { txScopeFor } from '#core/server/utils/after-commit'
import { findChannel } from '../utils/channels'
import { revokeConsent } from '../utils/consent'

export default defineNitroPlugin(() => {
  registerPermissions(CRM_PERMISSIONS, CRM_PERMISSION_META)
  registerDefaultGrants('crm', CRM_DEFAULT_GRANTS)
  registerApp({
    id: 'crm',
    title: 'CRM',
    path: '/crm',
    icon: 'i-lucide-contact',
    requiredPermission: 'crm.access',
    defaultStatus: 'available',
    category: 'people'
  })
  registerNavItem({
    appId: 'crm',
    title: 'Contacts',
    path: '/crm/contacts',
    icon: 'i-lucide-users',
    requiredPermission: 'crm.contacts.read',
    order: 10
  })

  registerUserSetting<CrmContactFilter[]>({
    namespace: CRM_CONTACT_FILTERS_NAMESPACE,
    key: CRM_CONTACT_FILTERS_KEY,
    default: [],
    perOrg: true,
    parse: parseCrmContactFilters
  })

  registerRecordType(contactsManifest)
  // Contacts can be named in people fields that allow them (a task's assignees).
  registerRecordsPeopleType(contactsManifest.key)
  registerRecordsStorageDriver(channelStorageDriver)
  registerRecordsClosingHook(revokeConsentClosingHook)
  registerRecordsPatchGuard(accountLinkPatchGuard)
  registerRecordsLinkResolver(async (_tx, { typeKey, recordId }) =>
    typeKey === contactsManifest.key ? `/crm/contacts/${recordId}` : null)

  registerCrmChannelType({ typeKey: 'email', label: 'Email', icon: 'i-lucide-mail', valueFormat: 'email' })
  registerCrmChannelType({ typeKey: 'phone', label: 'Phone', icon: 'i-lucide-phone', valueFormat: 'phone' })
  registerCrmConsentPurpose('marketing', {
    title: 'Marketing',
    description: 'Bulk marketing and campaign messages.'
  })
  registerCrmConsentPurpose('transactional', {
    title: 'Transactional',
    description: 'Operational messages tied to the recipient\'s own activity.'
  })

  // An unsubscribe reported by a mail provider revokes the purposes its stream
  // maps to (consentPurposesForUnsubscribe) in the org the mail came from (an
  // org-owned account's own org, never one an event names).
  registerMailEventHandler({
    id: 'crm:unsubscribe',
    types: ['unsubscribed'],
    handle: async (event) => {
      const purposes = consentPurposesForUnsubscribe(event.stream)
      if (!purposes.length) return
      await txScopeFor(event.orgId)(async (tx) => {
        const channel = await findChannel(tx, { channelType: 'email', value: event.recipient })
        if (!channel) return
        for (const purpose of purposes) {
          await revokeConsent(tx, { userId: null }, { channelId: channel.id, purpose, source: event.stream ? `mail:${event.stream}` : 'mail' })
        }
      })
    }
  })
})
