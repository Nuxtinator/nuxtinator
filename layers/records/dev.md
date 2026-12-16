# Records layer — maintainer notes

Working doc for sessions building on `@nuxtinator/records`. [README.md](README.md) is the
consumer-facing overview; this file records the *decisions*, their rationale, and the
traps. Contacts, channels and consent live in the crm layer
([../apps/crm/dev.md](../apps/crm/dev.md)).

## What this layer is

The generic **record kernel**: record types and fields, storage, the list engine,
sharing, comments, activity, closing, the schema builder, the built-in `item` and
`task` types, and a `/records` app. Other layers plug in through registries (crm adds
contacts and channels, views adds boards). Works in single-tenant mode and org-scoped
multi-tenant mode with no mode-conditional code — everything rides the tenant
transaction.

## Decision log (what we chose and why)

**Storage: one `records_entries` table, promoted hot columns + JSONB — not CTI, not EAV, not runtime DDL.**
Promoted real columns (`name`, `status`, `record_type`, timestamps) carry the fields
every list query filters/sorts on; all other single-value scalars live in the `data`
JSONB doc; multi-value kinds get row-per-value satellites. Full EAV (WordPress
postmeta, what D.T suffers under) pays a join per field on the hottest queries; pure
JSONB starves the planner on hot fields. Runtime DDL (Twenty-style) was rejected
because org-created types would need per-org DDL under shared-schema RLS. The storage
router keeps a per-type extension table (class-table inheritance) reachable later
without rearchitecting — a manifest could map its fields to real columns.

**One field-kind registry drives everything.** `storageOf()` + the kind vocabulary in
[app/utils/records-manifest.ts](app/utils/records-manifest.ts) decide storage,
validation, rendering (`app/utils/field-kinds.ts` dispatcher), and filter compilation.
D.T's plague of parallel hand-maintained type lists is the anti-pattern this exists to
avoid. Adding a kind touches the vocabulary + router + one renderer + one validator —
nothing else. A storage class the kernel doesn't implement (crm's `channels`) comes in
through `registerRecordsStorageDriver`.

**Definitions: code manifests ⊳ org-scoped DB overrides (defineSettings).**
Code-shipped types are `registerRecordType(manifest)` calls; the DB stores ONLY
explicit overrides and admin-created entries (the repo's code-owned-defaults rule —
never persist a value equal to the code default; revert = delete the override).
Admin-created *types* are `records_types` rows with `is_custom`; admin-created
*fields* are `records_fields` rows WITH `kind` set. Both surface through the
readers' orphan path — `includeOrphans` in
[server/utils/definition-settings.ts](server/utils/definition-settings.ts) is
**correctness, not admin sugar** (unlike core's apps-catalog precedent). Custom types
get a synthesized intrinsic `name` field (`RECORDS_INTRINSIC_NAME_FIELD`) — label
overridable, never deletable — and the default Open / Done status. Admin field kinds
(`RECORDS_ADMIN_FIELD_KINDS` in [server/utils/schema-admin.ts](server/utils/schema-admin.ts))
exclude `user_select` (code-owned assignment semantics); `connection` is allowed but
forward-only, since reverse keys pair two code manifests.

**assigned_to is multi-user**, and so is a task's assignee, stored in
`records_user_refs` (composite PK record/field/user) — never a column. A write
may give any people field one bare user id; the list becomes that person. Any future user-reference field reuses that table;
"assigned to me" is an indexed EXISTS.

**Rich text is Markdown, not HTML.** A `rich_text` field (a task's description) stores
a Markdown string in `data`, capped at 100,000 characters. The editor
(`fields/RichTextField.vue`, Nuxt UI's `UEditor` with `content-type="markdown"`) parses
it into its own node types, so nothing stored is ever rendered as markup and there is
no sanitizer to keep in step. Plain text written by agents or older rows is already
valid, and single newlines stay line breaks. A link to another record is the editor's
mention node, written `[@ id="<type>/<record id>" label="Name" char="#"]`. The label is
the name when the text was last saved; the editor swaps in each record's current name
(`GET /api/records/names`), for records the reader can open. Every write to a rich text
field rewrites that field's rows in `records_mentions` (`syncRecordsRichTextLinks`),
which is what `GET …/entries/:type/:id/mentions` reads for a record's "Mentioned in"
list. A person is the same node without `char`
(`[@ id="<user id>" label="Name"]`): a write that newly mentions someone tells them,
in the app and by email, but only if they can already open the record
(`notifyNewMentions`), since a mention shares nothing. An image is a
`records_attachments` row under the field key `text:<field key>`, written
`![name](attachment:<file id>)`, so it never shows among the record's attachments
fields. The editor uploads it as a draft (`POST …/entries/:type/:id/images`, see
[text-images.ts](server/utils/text-images.ts)) and swaps in the file's current signed
link to show it (the detail routes return them as `images`), swapping the id back to
save. After a write to a rich text field or to files, `syncRecordsRichTextImages` moves
the writer's drafts the text shows under the field's key, deletes a `text:` file no field
shows, and strips an image with no file. An image whose file is on an attachments field
also shows; taking it out of the text deletes that file.
Checkbox lists are GFM (`- [ ]`, `- [x]`). `recordsPlainText` flattens a value for
cards, tables and exports. A `@tiptap/*` package imported at runtime from layer code
must be listed in `vite.optimizeDeps.exclude` ([nuxt.config.ts](nuxt.config.ts)): Nuxt
UI loads TipTap unbundled, and a pre-bundled copy brings a second ProseMirror that
breaks every editor on the page.

**Only fields that hand a record to someone grant access.** A `user_select` field
lets the people it names see the record only when its def says `grantsAccess`
(task's assignee, contacts' assigned to); every other people field (an item's
People) only records who's involved. The rule exists so a member's private cards
never reach someone because they were mentioned on them. `visibilityPredicate`
restricts the user-refs leg to `recordsAccessGrantingKeys`. Admin-created fields
can't be people fields, so the flag is code-only.

**Assigning someone who can't see the record asks first.** Writes a person makes
pass `sharing: 'ask'` to `applyFieldPatch` (record routes, MCP, views drags and
card creation); a write that newly names someone in a granting field who can't
see the record by any other path (view_all, creator, share, a visibility source)
is refused with a 409 (`records.share_confirmation`, naming them) until resent
`confirmed`. The check runs after the request's other writes — a card created on
a view its assignee can already open doesn't ask. Another user's view_all is
answered by building their tenant context (`memberContext` in
[server/utils/share-confirmation.ts](server/utils/share-confirmation.ts)). System
writes (producer layers, inbound mail) omit `sharing` and never ask.

**Hierarchies: one parent link, a stored ancestor chain, access flowing down.**
A manifest connection to its own type marked `hierarchy: 'parent'` (task's
`parent`, paired with `subtasks` as `hierarchy: 'children'`) makes the type a
tree ([server/utils/hierarchy.ts](server/utils/hierarchy.ts)). A link is one
`records_connections` row from the child keyed by the parent field, whichever
side wrote it, so "one parent" is a property of storage and `parent`
filters see every link. `records_entries.ancestor_ids` holds each record's
ancestors root first; a move rewrites it for the record and everything under
it, and an AFTER DELETE trigger cuts it, so no delete path can leave a stale
chain. It exists so "who sees this" is one indexed lookup instead of a
recursive walk in every list query, and it's what the "is anywhere under"
filter reads. Whoever sees or edits a record sees or edits everything under
it: `visibilityPredicate` and `canUpdateRecord` rerun their record-scoped
checks over the ancestors (`anyAncestor`, which shadows `records_entries`
inside its subquery so visibility sources apply to ancestors unchanged).
Type-wide `view_all` was rejected as the way to show a team a project's
breakdown, since it opens everyone's personal tasks too; so was a separate
project-work type, which admins can't give an assignee or reverse links.
Because a parent shares, a person's move of an existing record into a tree
others can see asks first (`requireMoveConfirmation`), and linking a record
from the parent's side needs edit access to it, or anyone could pull a
record they can't see under one of their own.
An org can nest one type under another: a custom connection created with
`nesting` is a pair of `records_fields` rows whose config carries `hierarchy`
and `reverseKey`, read by `recordsHierarchyOf` beside the manifest's. The
link is still one row from the child keyed by the field naming its parent, so
that key may not be used by a connection on any other type (`createField`
refuses it). A chain can then hold several types; the ancestor checks apply
each ancestor's own type's rules (`recordsVisibilityScope().above`), and the
hierarchy is read from the type's fields per org instead of the registry. The
pair is made only at creation: turning an existing connection into one would
mean deciding which of a record's several links is its parent.
A connection can also be two-way without a hierarchy: a pair whose config
carries `pair: 'primary' | 'mirror'` and `reverseKey`. Like nesting, each link
is stored once, as a row from the primary's record keyed by the primary
(`applyMirrorOp` writes a mirror's links that way), and the mirror reads them
back through `recordsConnectionReverseKeys`. Writing from whichever side was
edited was rejected: the same link could be stored twice, a board grouped by
the primary would miss links set from the mirror, and removing the mirror
would hide them. Storing from one side also makes turning an existing one-way
field two-way a matter of adding the mirror. So the primary's key may not be
used by another type's connection, and every link already keyed by it must
run from its type to the target (`assertPrimaryKeyFree`). No access follows
the link, so adding one needs the caller to see the linked record
(`assertPairTargetsSeen`). Rows written from the mirror's side belong to the
primary's records, so, as with linking a child from its parent's side,
`applyMirrorOp` needs edit access to each record it adds or removes a link for,
bumps those records' `updated_at`, and leaves the links of records the caller
can't see. A copy (`repeat.ts`) skips the mirror, whose links the other
records hold, and keeps the original's primary links even where the caller
can't see the linked record (`copyOf`).

**Attachments: their own table, objects deleted by a trash queue.** Files on an
`attachments` field are `records_attachments` rows (bytes in private object
storage under `records/`). They arrive one upload at a time through the
attachments route; a field patch can only reorder or remove them, so a client
can never point a field at someone else's object. An AFTER DELETE trigger copies
each removed row's storage key into `records_attachment_trash` (no org data, no
RLS), which catches every path — a removed file, a deleted record, a deleted
view's files — and a Nitro plugin sweeps the queue every ten minutes, deleting
keys queued over an hour ago. A fresh upload is queued outside the request's
transaction and dequeued inside it, so an upload whose transaction rolls back
(a later file in the same request failing, say) is still swept. Links force
`application/octet-stream` and `attachment` for anything but plain images, so
stored HTML/SVG never renders on the storage domain. Hydrated
links are signed from the start of a six-hour window so they stay identical
between polls (core's `generateSignedUrl` takes the `requestDate`).

**Refs point at other layers' rows by id, resolved per caller.** A `ref` stores a bare id in `data`; its source (registered by the owning layer) labels it at read time, one `resolve` per source per page, so labels never go stale and a target the caller can't see stays unnamed. No foreign key exists, so a target deleted another way reads as `missing`. The owning layer deletes records it owns when their target goes (meetings deletes a meeting's tasks).

**Assignment notifications ride the sharing signal.** `applyFieldPatch` notifies whoever a write newly names in an access-granting field only when `sharing` is set — the same marker that says a person, not the system, made the write.

**Virtual fields in the list engine.** `RecordsListOpts.virtualFields` lets a layer
that keeps per-record values outside the kernel (a view's own fields) have them
filtered and sorted like type fields: each supplies a field def and a jsonb value
expression for the current row. Single-value kinds compare as a cast jsonb scalar,
list kinds through jsonb array operators. Field keys starting `vf_` are reserved
for them.

**Permissions & visibility.** Types without a `permissionPrefix` share one generic
`records.entries.*` set (slugs are code-owned; runtime types can't mint them);
contacts use `crm.contacts.*`. `records.schema.manage` gates the builder.
`permFor(typeKey, action)` resolves the slug. Visibility — `view_all` OR creator
(`records_entries.created_by`) OR shared (`records_shares`) OR referenced via a user
field OR a registered visibility source, on the record or (for a type with a
hierarchy) on a record above it — is compiled into every list/detail query in
[server/utils/list-records.ts](server/utils/list-records.ts). The type's `app`
(default `records`) gates its records the way a route's `appId` would
(`requireRecordType`).

**System writes have no creator.** A widget submission or a converted legacy row isn't a person's write, so `applyFieldPatch(…, { system: { actorLabel } })` leaves `created_by` null (records_009) and its activity rows carry the label with no actor. Using the submitter's own account was rejected: they're often not a member of the org, and `created_by` is `ON DELETE restrict`, so it would stop them deleting their account. A null creator grants nobody visibility.

**Three history streams, deliberately separate.** `records_activity` = the display
timeline (full old/new jsonb, no truncation — D.T's 250-char lesson; `actor_label` and
`note` support system/magic-link actors and non-field events; cascades with the
record). crm's `crm_consent_events` = compliance proof (channel-keyed, survives record
deletion). Core's `activity_logs` = host ops log; the kernel never writes it.
Comments (`records_comments`, nullable `author_id` + `author_label`) are their own
stream, merged with activity client-side in the Timeline component. A body is Markdown,
written like a rich text value. Its images are `records_attachments` rows under the
field key `comment:<comment id>`. An image uploaded for a comment not yet sent
(`POST …/entries/:type/:id/images`, open to anyone who can comment, images only)
waits under `comment-draft:<user id>`, the same draft a rich text field takes from;
adding or editing a comment moves the writer's drafts its text shows onto the comment
and strips any other image from the text. Editing an image out of a comment, or deleting
the comment, deletes the file, and the attachment sweep deletes drafts older than a day
(`sweepImageDrafts`). A comment that
newly mentions someone tells them, as a rich text field does.

**The schema builder lives in the org settings shell (`/@<slug>/settings/records`),
not the host admin shell, in multi mode.** Core's `/admin` is operator-gated and its
sections endpoint filters out anything with a `requiredPermission`; schema
customization is org-scoped data needing org context. Single mode has no org settings
shell, so there it sits at `/admin/records`. The page bodies are shared components
(`RecordsSettings{Catalog,Type,Permissions}Page`); `useRecordsSettingsPath()` builds
links into whichever shell is active. The records app is registered with
`launcher: false`: members don't browse raw records (Views is their surface), so it
has no launcher tile or rail entry, but its record pages stay reachable by link.

## Table inventory (11)

`records_entries`, `records_field_entries` (tags/multi_select/link rows,
`normalized_value` for dedupe + reverse lookup), `records_user_refs`,
`records_connections` (from/to + field_key, reverse reads resolved via manifests'
`reverseKey`), `records_attachments` (files, see above), `records_shares`,
`records_activity`, `records_comments`, `records_types`, `records_fields`, and
`records_attachment_trash` (unscoped queue of storage keys to delete).

Migration rules: the tables were created as `crm_*` by `crm_001`–`crm_012` (kept
under their original names here) and renamed by `records_001`; a regular migration
that touches them must sort after `records_001`, so it is a `records_NNN` file, never
`crm_NNN`. **No `org_id` in regular migrations** (T-files run last and never run in
single mode). CHECK constraints only on code-owned-forever vocabularies (share level)
— never on record_type/status/field_key. RLS does not scope unique constraints, so the
global uniques on `records_types`, `records_fields` and the record/user link must be
rebuilt org-leading in multi mode (crm's `crm_T002`/`T003`, or `records_T001` on hosts
without crm).

## Layer structure

```
app/utils/records-manifest.ts    ← #records alias: kinds, manifest types, storageOf, client registries
app/utils/manifests/             ← item and task manifests
app/utils/permissions.ts         ← slugs + meta + default grants + #permissions augmentation
app/utils/field-kinds.ts         ← client kind dispatcher (renderer component + formatter + filter ops)
app/composables/useRecords*.ts   ← types, list, record, users, shares, timeline, schema-admin,
                                   permissions-admin, sidebar, org-key (cache key for org-scoped state)
app/utils/filter-builder.ts      ← filter builder helpers (fields a filter names, empty rules, completeness)
app/components/records/          ← UI (auto-named Records*); fields/ = one editor per kind; settings/ = builder;
                                   FilterModal / FilterGroupEditor / FilterRuleRow = the filter builder
app/pages/records/               ← index, [type]/index, [type]/[id], settings/…
client/                          ← #records/client: field settings, formatters, filters
server/utils/                    ← kernel: records-registry, definition-settings, record-storage
                                   (hydrateRecords/applyFieldPatch), list-records, closing, comments,
                                   activity, shares, schema-admin, records-perms, type-permissions,
                                   role-grants-admin, user-grants, normalize, attachments,
                                   share-confirmation, hierarchy, ancestors
server/exports/index.ts          ← #records/server barrel — lives OUTSIDE server/utils so nitro's
                                   auto-import scan doesn't double-register its re-exports
server/routes/api/records/       ← entries/[type]/…, schema/…, comments/…, users
server/plugins/register-records.ts ← boot registrations (perms, grants, app tile, nav, item, task)
server/plugins/records-attachment-sweep.ts ← deletes queued attachment objects from storage
mcp/                             ← records_* data and schema tools
migrations/  tests/  README.md
```

## Hard-won gotchas (do not relearn these)

1. **postgres-js double-encodes pre-stringified JSONB params.** Binding
   `JSON.stringify(x)` with a bare `::jsonb` cast stores a jsonb *string scalar* and
   `{} || scalar` silently degrades the doc to an array. Always bind through
   **`::text::jsonb`**. (Typecheck/lint/boot all miss it.)
2. **reka-ui throws on `''` select-item values** — empty string is its reserved
   clear-selection sentinel, and the throw happens in `ComboboxItem` setup, wrecking
   the whole popup subtree with cascading null-unmount errors. Use a sentinel value
   (`__none__` pattern in FieldEditor) or `null` (allowed — KeySelectField's clear item).
3. **Everything takes the tenant `tx`.** The org GUC (and therefore
   `current_org_id()`, the DEFAULT for every org_id) exists only inside
   `defineTenantHandler`/`withOrgPermission` transactions. Webhook-ish paths must
   resolve the org first (`runInOrgTransaction`). Kernel functions never import `db`.
4. **`updated_at` has no trigger** — kernel write paths bump it; direct SQL won't.
5. **No cross-request caching of merged definitions** — a cached org-A read served to
   org-B is an RLS bypass by memory. Per-event memo only (the evaluator's per-
   `TenantContext` WeakMap).
6. **Client-side slug checks can't answer per-type questions.** Core's
   `usePermissions()` store carries the caller's effective slugs, but a
   per-type roleGrants row overrides slugs in either direction — so the UI
   gates on server-evaluated flags only (`capabilities` on the record detail,
   `canRead`/`canCreate` on the types GET), never on `hasPermission('records.…')`.
7. **eslint's base path is `dev/`** — layer files sit outside `bun run lint`; match
   style by hand or lint with a wrapper config. `vue/multi-word-component-names` hits
   on `Sidebar.vue` are a known false positive of wrapper configs.
8. **Org switching is SPA navigation — client caches survive it.** Every
   `useState`/module cache of org-scoped data must be keyed by the active org slug
   (`useRecordsOrgKey()`); an unkeyed cache serves org A's data inside org B (stale user
   directory = share picker offering non-members → 400 "Unknown user", assigned
   avatars rendering raw ids). Same-type org switches also reuse the page component
   (one aliased route record, only the `orgSlug` param changes), so per-org fetch
   watches must include the org key, not just `route.params.type`.

## Per-type permissions

Fixes two D.T limitations — read-implies-update and no role-plus-extras — plus
the custom-type granularity gap ("volunteers see trainings but not donations").

**Evaluator** ([server/utils/type-permissions.ts](server/utils/type-permissions.ts),
exported via `#records/server`). `resolveTypePermission(tx, ctx, typeKey, action)`
is the single answer to "may this caller perform \<action\> on \<typeKey\>?".
Decision order: (1) `admin` role → true; (2) direct user grants containing
`permFor(typeKey, action)` → true — personal grants are slug-level and
additive, a role-keyed row can never subtract them; (3) OR over the caller's
roles with **override-with-fallback** semantics: a present
`roleGrants[role][action]` entry IS that role's answer in either direction, an
absent entry falls back to the role's OWN slug set; (4) team rows
(`teamGrants[groupId][action]`) for any team the caller is on → true — teams only
add. (Ceiling/AND semantics were rejected: a matrix checkbox that silently does
nothing without the matching slug is the D.T two-places-to-look trap.)
`resolveTypeCapabilities` answers all six actions in one pass;
`requireTypePermission` / `requireRecordUpdate` are the route gates;
`canUpdateRecord` additionally accepts an edit-level share or a visibility source's
`editPredicate`.

**Storage.** Per-type role and team grants ride on the type's `records_types` row
under `config.roleGrants` / `config.teamGrants` (explicit entries only — org data,
never code defaults), written full-replacement with the usual minimal-row rules.
Direct grants live in core's `user_permission_grants` (user-global in single mode,
org-scoped by RLS in multi; no denies exist anywhere), via
`#core/server/utils/permission-grants`. Share levels: `level` (`view` | `edit`) on
`records_shares` — `edit` grants record-scoped update to a user without the type-wide
slug; delete has no share-level equivalent.

**Capability flags.** The record detail returns `capabilities { canEdit,
canShare, canDelete }` (canEdit = `canUpdateRecord`); the types GET returns
`canRead`/`canCreate` per type. UI gates on these server-evaluated flags, not
client-side slug checks (gotcha 6).

**Admin surface: `/@<slug>/settings/records/permissions`** (`/admin/records/permissions` in single mode; gated `records.schema.manage`).
A roles × actions matrix per record type — tri-state cells where Inherit
renders the role's slug fallback muted and Allow/Deny write explicit rows;
the admin row is locked always-allow — backed by GET/PUT
`/api/records/schema/types/:type/role-grants`. The GET's `effective` map is computed
per role so the matrix is honest about what each cell resolves to. Plus per-user
extra grants (GET/POST `/api/records/schema/user-grants`, DELETE
`.../user-grants/:userId/:permission`; orphan slugs flagged and revocable) fed by the
registered catalog (GET `/api/records/schema/permissions`). The role list = core's
static roles (host + app-static) + `custom_roles` rows, assembled server-side in
[server/utils/role-grants-admin.ts](server/utils/role-grants-admin.ts).

Traps specific to this system:

- `config.roleGrants` / `config.teamGrants` writes are jsonb — **`::text::jsonb`**
  binding (gotcha 1) applies to every raw-SQL touch of the column.
- The evaluator memoizes per `TenantContext` (WeakMap) — a request that writes
  grants and then re-evaluates with the same ctx reads **stale grants**.
  The write routes never re-run the evaluator; they rebuild their response via
  `buildRoleGrantsView`, which reads fresh state.
- Per-role fallback answers need `getRolePermissions(tx, [role], orgId)` for
  that single role — `ctx.perms` is the caller's pre-unioned effective set and
  cannot answer per-role questions.
- The evaluator ignores token scopes. Routes reached by OAuth clients narrow by scope
  themselves (`records.read` / `records.write`) before calling it.

## Deferred (planned, not built)

Dedup detection/merge UI · mentions/reactions · location field kind ·
OAuth grants union (core's `getUserPermissions` — what the oauth layer
intersects scopes with — unions role perms only, so direct
`user_permission_grants` never reach token power) · org-role OAuth gap
(same function reads global `users.roles`, not per-org membership roles, so
org-granted roles don't shape tokens either) · single-mode custom-role
creation surface (only tenancy ships create/edit endpoints —
`/api/o/:slug/roles`) · import/export · soft delete/trash · reverse keys on
admin-created connections · fresh-DB single-mode e2e.
