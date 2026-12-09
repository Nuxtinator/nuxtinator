# CRM Layer

The contacts app on top of [`@nuxtinator/records`](../../records/): the code-shipped **contacts** record type, communication channels (address identities shared across records), consent per channel and purpose, suppression, and the contacts UI under `/crm/contacts`. Record storage, sharing, comments, the schema builder and the list/detail views are the records layer's.

## Data model

Six tables: `crm_channels` (one row per distinct address, shared by every record that links it through `crm_contact_channels`), `crm_channel_types` (admin-created channel types), `crm_channel_consents` (current state per channel+purpose), `crm_consent_events` (the append-only proof log, which survives channel erasure via a value snapshot + fingerprint) and `crm_channel_suppressions`. The tenancy retrofits `crm_T001`–`crm_T003` predate the records layer and also cover the kernel tables under their old names.

## How crm plugs into records

- A storage driver for `communication_channel` fields ([server/utils/channel-storage.ts](server/utils/channel-storage.ts)): hydration, filters, search and writes go through the channel service. It adds a `consent` filter operator to every address field ([server/utils/consent-filter.ts](server/utils/consent-filter.ts)), value `{ purpose, status: 'opt_in' | 'opt_out' | 'none' }`: a record matches when any one of the field's addresses does; a suppressed address (a CRM block or the mail kernel's list, as `isSuppressed`) isn't opted in; `none` means the field has addresses and none of them has a consent row for the purpose. Hidden purposes aren't offered; an unregistered one is a 400.
- A closing hook ([server/utils/consent-on-close.ts](server/utils/consent-on-close.ts)): closing a contact with a reason flagged `revokesConsent` ("Asked to be removed") revokes every opted-in consent on its addresses.
- A patch guard ([server/utils/account-link.ts](server/utils/account-link.ts)): a contact linked to a user account takes its name and email addresses from that account, so the record routes refuse to change them.
- Client registrations ([app/plugins/register-crm-ui.ts](app/plugins/register-crm-ui.ts)): contacts live under `/crm/contacts`, channel fields render through the channel widget, the schema builder picks a channel type for new channel fields, and the records settings page lists channel types.

Contacts carry their own slugs (`crm.contacts.*`, plus `crm.access` for the app) and opt out of board-granted visibility: putting a contact on a shared board never widens who can see that person.

## Server surface

`#crm/server` exports the channel functions (`claimChannel`, `findChannel`, `linkChannel`, `unlinkChannel`, …), consent (`grantConsent`, `revokeConsent`, `getConsentState`, `getConsentEvents`, `canSend` — **the** delivery gate), suppression, and the channel-type catalog. Register more channel types and consent purposes with `registerCrmChannelType` / `registerCrmConsentPurpose`, and shape the consent purposes with `configureCrmConsentPurpose` / `unregisterCrmConsentPurpose` (see [Consent purposes](#channels-consent-suppression)).

## MCP tools

`crm_get_addresses` (`records.read`), `crm_link_channel`, `crm_unlink_channel`, `crm_set_consent` (`records.write`; consent requires `source` and `evidence`). Record reads and writes are the records layer's tools.

## Channels, consent, suppression

An address (`email`, `phone`, custom types) is a **shared identity**: one `crm_channels` row per normalized value, linked to any number of records. Editing a value on a record claims the new address and relinks — identity rows are never mutated, because consent and suppression state hang off them. Consent is keyed to the channel, not the record: one opt-out covers every record holding that address. State changes are idempotent (re-asserting writes no event) and each real change appends one compliance event carrying the literal value snapshot and a `sha256(kind:normalized)` fingerprint, so the proof outlives erasure. Suppressions are first-write-wins per channel; only `manual` ones are clearable. Senders never check any of this piecemeal — they call `canSend`.

**Stored values are plain.** An email typed as `Name <address>` or `mailto:address` is stored as the address alone (254 characters at most), and a phone number as its canonical digits; `normalizeChannelValue` returns that form as `plain`.

**One address per field.** A `communication_channel` field declared with `single: true` holds at most one address: `linkChannel`, and so the channels route, record create and patch and the MCP tools, refuse a second with a 409 (`data.code: 'single_channel'`), changing the existing address still works, and the channel widget hides its add row once the field has one. The contacts type ships without it. A host turns it on by registering the type again from a Nitro plugin that runs after this layer's (a plugin in a layer listed after `crm` in `extends`; the host's own `server/plugins` run first):

```ts
import { getRegisteredRecordType, registerRecordType } from '#records/server'

export default defineNitroPlugin(() => {
  const contacts = getRegisteredRecordType('contacts')
  if (!contacts) return
  registerRecordType({
    ...contacts,
    fields: { ...contacts.fields, contact_email: { ...contacts.fields.contact_email!, single: true } }
  })
})
```

**Consent purposes.** The layer registers `marketing` and `transactional`; a layer or host adds its own with `registerCrmConsentPurpose(key, { title, description?, hidden?, mailStreams? })`. From any Nitro plugin, in either order relative to this layer's, a host removes a default with `unregisterCrmConsentPurpose('transactional')` or changes one with `configureCrmConsentPurpose(key, { hidden: true })`. A hidden purpose stays valid: consent for it can be recorded and shows in the panel's history, but the consent panel and `crm_get_addresses` don't offer it. A removed purpose is refused by `grantConsent` / `revokeConsent` (400); its earlier events still show, under its key.

```ts
import { configureCrmConsentPurpose, registerCrmConsentPurpose, unregisterCrmConsentPurpose } from '#crm/server'

export default defineNitroPlugin(() => {
  unregisterCrmConsentPurpose('marketing')
  unregisterCrmConsentPurpose('transactional')
  registerCrmConsentPurpose('news', { title: 'News', mailStreams: ['news'] })
})
```

A mail provider's unsubscribe revokes every purpose whose `mailStreams` lists the mail's stream; for a stream no purpose lists, it revokes `marketing` while that is registered, and nothing otherwise. The inbox contact form's consent checkbox opts in to the purpose the form names (`consentPurpose`), else `marketing` while it is registered.

**A person's own opt-out stands.** `verbal`, `form` and `other` (`CRM_STAFF_CONSENT_SOURCES`) are the sources staff record consent under, and the only ones the consent route and `crm_set_consent` accept. A change under any other source is the person's own or a mail provider's: the inbox contact form's `contact_form`, a provider's unsubscribe (`mail`, `mail:<stream>`), a host's signup or unsubscribe page under a source of its choosing. While a (channel, purpose) is opted out under such a source, `grantConsent` refuses an opt-in that names a staff source or none (409, `data.code: 'consent_withdrawn'`); an opt-in under a person-facing source goes through only when the channel is verified, since anyone can type another person's address into a public form. The inbox contact form leaves such an opt-out in place and still takes the message. Staff can record an opt-out at any time. A host's person-facing flow must therefore pass its own source, never one of the three staff ones.

## Saved filter tabs

The contacts list ([app/pages/crm/contacts/index.vue](app/pages/crm/contacts/index.vue)) shows each person's saved filters as tabs under the search bar: All, then their filters in the order made ([CrmContactFilterTabs](app/components/crm/ContactFilterTabs.vue)). They are personal and kept per org, in core's per-user settings store as the user setting `crm:contact_filters` (`perOrg`, default `[]`), a list of `{ id, name, where }` with `where` a records filter tree. `parseCrmContactFilters` ([app/utils/contact-filters.ts](app/utils/contact-filters.ts)) keeps at most 50, cuts names to 80 characters and drops malformed entries; it doesn't check the tree against the type's fields, since those change. `useCrmContactFilters` reads and edits the list.

The page keeps the filter itself (`RecordsListView`'s `where`), selects a tab with `?tab=<id>` and shows a `?where=` link without a tab as an unsaved tab. The Filter button opens the records filter builder with a Name field; on a saved tab Save updates it and "Save as new tab" adds one. Other record types keep the plain list: named, shared filters on them are views.

## Development

Host wiring, tests, and seeds follow the monorepo conventions: `bun run test -- --project crm` from `dev/` runs the layer's vitest project; `bun run seed` seeds eight demo contacts with channels, consents, a shared address, a relation pair, and comments.
