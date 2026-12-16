# Records Layer

The record kernel: record types and their fields, the records themselves, and everything generic about them — storage, the list engine, sharing, comments, activity, closing, the schema builder, and a `/records` app for browsing any type. Other layers build on it: `crm` adds contacts with communication channels and consent, `views` adds kanban boards and tables, producer layers (meetings) write tasks and point them at their own rows with `ref` fields. Works single-tenant out of the box; org-scoped with `@nuxtinator/tenancy`.

## Data model

Twelve tables: `records_entries` (one row per record of any type, with promoted `name`/`status` columns and a jsonb `data` bag), the multi-value storage classes `records_field_entries`, `records_user_refs`, `records_connections`, `records_attachments` (files on attachments fields, bytes in private object storage), plus `records_shares`, `records_activity`, `records_comments`, the schema-builder override tables `records_types` / `records_fields`, `records_attachment_trash` (storage keys of deleted files, emptied by a background sweep), and `records_reminders` (the reminder queue, see Reminders). The first nine were created as `crm_*` by `crm_001`–`crm_012` (kept under their original names in [migrations/](migrations/)) and renamed by `records_001`; `records_T001` scopes them per org on hosts without the crm layer. `records_003` / `records_T002` add the attachment tables, `records_006` / `records_T004` the reminder queue.

A record can carry `user_id`, the user account of the person it describes (one record per type per user).

A record the system wrote rather than a person has no creator (`created_by` is null): a write with `applyFieldPatch(…, { system: { actorLabel } })` records no creator on create and shows `actorLabel` ("Feedback form") as the actor of its activity rows. The feedback layer writes widget submissions this way.

Where a field's values live is decided by its kind (`storageOf` in [app/utils/records-manifest.ts](app/utils/records-manifest.ts)): promoted column, jsonb key, entry rows, user refs, connection edges, attachment rows, or a registered storage driver (`channels`, provided by crm).

## Lists and filters

A type's list page (`RecordsListView`) has a search box (it matches the name, a storage driver's values such as addresses, and the type's searchable fields), a status select and a "Filter · N" button that opens the filter builder (`RecordsFilterModal`): rules and groups one level deep, each matching all or any, over the record's own columns and every field kind. Views use the same builder for their tabs. The tree lives in the page URL as `?where=<json>` and goes to `GET /api/records/entries/:type?where=<json>`, which compiles it through the list engine (`RecordsListOpts.where`) and ANDs it with `filters`; a malformed tree is a 400. A tags rule suggests the tags already used on records the caller can see (`GET /api/records/entries/:type/tags?field=`). The operators each kind offers are in [client/filters.ts](client/filters.ts); a storage driver may add its own to its fields with `filterOps` / `filterOp` (crm adds an address field's consent), and the field settings endpoint serves them as `filterOps`, so the builder and `records_list_types` offer them.

## Refs

A `ref` field points at one thing another layer owns, not a record: a task's meeting. It stores the target's id as a jsonb key and names a `source` the owning layer registers with `registerRecordsRefSource({ source, label, resolve, search })`. `resolve` turns ids into `{ label, url }` for the caller (or says a target is hidden); `search` feeds the picker. A ref reads back as `{ id, label, url }`, or `{ id, label: '', hidden: true }` / `{ id, label: '', missing: true }` when the caller can't see the target or it's gone. Writes accept only targets the caller can see; a value the record already holds is left alone. Filters offer is / is not / empty / not empty. `GET /api/records/refs/:source?q=` lists targets for pickers; `?ids=` resolves chosen ones. Ref fields are code-declared only (the schema builder doesn't offer them), usually added to another layer's type with `registerRecordFieldExtension`.

## Attachments

An `attachments` field holds uploaded files. They arrive through `POST /api/records/entries/:type/:id/attachments?field=<key>` (multipart, 25 MB a file, 50 a field) or the two-step MCP upload (`beginRecordAttachmentUpload` hands out a presigned PUT URL, `completeRecordAttachmentUpload` attaches what was stored there), never through a field patch; a patch only reorders or removes them. Hydrated values are `{ id, name, mime, size, url }`, with a signed link that stays the same for six hours so browsers cache images. Only PNG, JPEG, GIF, WebP and AVIF open in the browser; every other file downloads as a plain byte stream, so an uploaded HTML or SVG page can't run. An attachments field can't be required, since files arrive after the record exists. A card layout may name an attachments field as its `cover`: boards show its first image on top of each card. Deleting a file, or its record, queues the stored object for deletion. Other layers keep files for their own per-record fields in the same table under a namespaced field key (`views:<viewId>:<fieldKey>`), through `addRecordAttachment` / `listRecordAttachments` / `deleteRecordAttachments`.

## Status

Every record type has a status field, so every record can be closed. A type whose code declares no status column (items, admin-created types) gets the default one, Open / Done with Done closed ([definition-settings.ts](server/utils/definition-settings.ts) → `RECORDS_DEFAULT_STATUS_FIELD`). Admins rename it and add, relabel, recolor or remove options in the schema builder; the field can't be hidden, and a status always keeps at least one open and one closed option. A record with no stored status reads, filters and sorts as the field's default.

## Tags

Every record type has a tags field under the key `tags`, always shown. A type whose code declares no `tags` field gets the default one (`RECORDS_DEFAULT_TAGS_FIELD`); a manifest that declares its own places it. Admins can rename it but not hide it, and no other field can take the key. As someone types a tag, the field suggests the tags already on that type's records they can see, most used first, and offers Create only when what's typed matches none of them in any case (`GET /api/records/entries/:type/tags?field=&q=`, `listRecordsTagValues`).

## Due dates

A type names its due-date field with `dueField` (a manifest key, or picked in the schema builder; tasks use `due_date`). A type with one also has a `reminder` field and a `repeat` field; other types have neither. Both count from the due date, so setting either without one is refused, and clearing the due date clears them ([due-date.ts](server/utils/due-date.ts)).

## Reminders

The `reminder` field (`RECORDS_REMINDER_FIELD`) says how long before the due date to remind: on the due date, 1 or 3 days, 1 or 2 weeks, or 1 or 3 months before. The day it falls on goes into `records_reminders`, and moves whenever the due date or the option changes; a day already past isn't queued. A sweep that runs every minute ([reminders.ts](server/utils/reminders.ts)) sends the reminders whose day has come (UTC): "Reminder: ‹name›", in the app and by email, to the record's assignees (its access-granting people fields), or to whoever set the reminder when it has none, among those who can open the record. A closed record's reminder is dropped unsent. Under tests the sweep runs through `POST /api/_test/records-reminders`.

## Repeat

The `repeat` field (`RECORDS_REPEAT_FIELD`) is every week, month, 3 months or year.

Closing a record that repeats makes the next one ([repeat.ts](server/utils/repeat.ts)): a copy with the type's default status, its due date moved forward by whole intervals from the old one until it isn't past (a report due 15 Jan comes back 15 Apr, 15 Jul, …), and its other dates moved by the same amount. Its reminder counts from the new due date. The copy keeps the creator, field values, assignees, links, tags, parent and shares, takes copies of the files (rich text images point at the copies), and its subtasks are copied the same way, back to their default status. Comments and activity start fresh. The closed record stops repeating, and both records note the other in their activity. `registerRecordsRepeatHook` lets other layers carry their own per-record state over (the views layer puts the copy on the same hand-picked views).

## Duplicate

`duplicateRecord` (in [repeat.ts](server/utils/repeat.ts)) copies a record as new work of the caller's, who becomes its creator. The copy carries the same things a repeat's does, with its dates unchanged and its repeat and reminder kept. An open status carries over, and a closed record's copy starts at the type's default status without its closing reason. Its subtasks are copied in their order, by the same rules. The copy keeps its parent, and sits right after the original when the order under that parent is set and the caller can change it. Its activity says what it was copied from. Repeat hooks don't run: the caller decides what of its own state the copy takes (the views layer's duplicate route). The caller checks the type's create permission and that the original is visible.

## Built-in types

`item` — a freeform card: name, notes, tags, link, date, people, priority (low / medium / high), attachments (its first image is the card cover) and the default Open / Done status. People only records who's involved: naming someone doesn't share the item.

`task` — name, status (To do / In progress / Done, keyed `open` / `in_progress` / `done`; done is closed), assignees (one or more people; a write may give a single user id in place of the list), priority (low to urgent), start and due dates, repeat, reminder, tags, parent task with subtasks (cards show subtask progress), description (rich text) and attachments. Tasks nest to any depth; see Hierarchies.

## Hierarchies

A type whose manifest marks a connection to itself with `hierarchy: 'parent'` (and its `reverseKey` pair with `hierarchy: 'children'`) arranges its records in trees: tasks do, through `parent` / `subtasks`.

An org can also nest one type under another in the schema builder: a connection field created with a Nesting choice (`nesting: 'children'` or `'parent'` on `POST …/schema/types/:type/fields`) makes a field on each type, e.g. "Tasks" on an org's own Deliverables type and "Deliverable" on tasks. A tree can then mix types: a deliverable, its tasks, their subtasks. The choice is made when the field is created and can't be changed after. Deleting either field deletes the other and the links, and the records that sat under a parent through it become top-level. The key of the field naming the parent must not be used by a connection on any other type.

A plain connection can be made two-way instead, with no hierarchy: `reverse: { label, key? }` on `POST …/schema/types/:type/fields`, or on `PATCH …/fields/:key` for a one-way custom connection that already holds links. It adds a field to the target type (e.g. "Sites" on Servers for Sites' "Runs on") that shows the same links from there; a link set on either side shows on both, and no access comes with it. The field's `pair` is `'primary'` on the field the admin made and `'mirror'` on the one added. Deleting the primary deletes the mirror; deleting the mirror leaves the primary one-way with its links. The primary's key must not be used by a connection on any other type, and adding a link needs the caller to see the linked record. The links are the primary's records' own, so a change made from the mirror's side needs edit access to each record it changes, marks those records updated, and leaves the links of records the caller can't see. Duplicating or repeating a record copies the primary's links, never the mirror's. The MCP tools take the same `reverse` on `records_add_field`, `records_create_type` and `records_update_field`.

- A record has one parent, of its own type or another. Writing either field of a pair sets it, a record with two kinds of parent field (a task's parent task and its deliverable) leaves one when put under the other, and a record can't be put under itself or under anything below it.
- Access comes down across types: whoever sees a deliverable sees its tasks, by the deliverable type's own rules (its shares, its views, and `view_all` on it). The type's read permission still applies to each record.
- Whoever can see or edit a record can see or edit everything under it. Sharing a big task, assigning it, or putting it on a hand-picked view shares its whole breakdown; a task with no shared ancestor stays as private as before.
- Moving an existing record under one other people can see asks first, like assigning someone does (`records.share_confirmation`, with a `title` and `confirmLabel` and no `users`). It asks when any record the move puts above it is shared, assigned or on a shared view, so a move from a private branch to a shared branch of the same tree asks too. It doesn't ask when everyone in the org holds `view_all` on the moved record's type, since they already see it and everything under it. Creating a record under a parent doesn't ask, and neither does a move that puts nothing new above the record.
- Moves in an org run one at a time (`lockRecordsHierarchy`), so two at once can't make a loop or leave a record with two parents.
- A record's share list (`GET …/shares`, `via`) also lists what shares each record above it that the caller can see: the people it's shared with or assigned to (`sourceId: 'records:ancestor'`) and the views holding it (`through` names the record).
- Linking a record from its parent's side takes the right to see and edit that record.
- Filters: "Parent is empty" keeps a list to the top level, "Subtasks is empty" to the leaves, and the parent field's "is anywhere under" (`op: 'under'`) matches at any depth.
- Deleting a record leaves what was under it as roots.
- The records under one parent have one shared order: sort by `position` to list them in it, with the ones nobody placed after, oldest first. `placeRecordUnder(tx, ctx, parentId, recordId, { after, before })` moves one ([child-order.ts](server/utils/child-order.ts)); it takes edit access to the parent (`canOrderRecordsUnder`). A caller that also edits one of those records in the same transaction takes `lockRecordsOrderUnder` first. A record put under another parent loses its place, and `position` is a reserved field key.

Orgs hide the fields they don't want from the schema builder, and can hide either type. Members hold no `view_all`, so items and tasks are personal by default: a caller sees records they created, records shared with them, tasks assigned to them, and records on hand-picked views they can open (see Visibility).

## Extension points

Server, from a Nitro plugin, via `#records/server`:

- `registerRecordType(manifest)` — a code-declared type. A field marked `readOnly` is set only by system writes: people see its value and their writes to it are refused, on create too. A long text field marked `emptyAsButton` is an add button under the record's main text while empty, instead of an open editor. A manifest may name `permissionPrefix` (its own slug namespace; contacts use `crm.contacts`), `app` (the app whose per-org switch gates its records), `boardsGrantVisibility: false` (opt out of board-granted visibility), and a default `card` layout (with an optional `cover` attachments field). A `user_select` field with `grantsAccess: true` lets the people it names see the record; every people field an admin adds in the schema builder does. A `user_select` field with `multiple` and `selfService: true` (the schema builder's "People add themselves" switch, `config.selfService`) lets everyone who can see a record add or remove themselves without edit access: its row always shows on the record page with an Add me / Remove me button, and `PATCH /api/records/entries/:type/:id` and `records_update` accept a patch from a reader when it only adds or removes the caller there (`{ values: [{ value: <own user id>, delete? }] }`; `requireRecordPatch` is the gate). With `readOnly` too, that is the only way anyone changes it. A `user_select` field with `peopleRecords: true` (a task's assignees; for other people fields the schema builder's "Also allow contacts" switch, `config.peopleRecords`) can also name records of the type a layer registers with `registerRecordsPeopleType` (the crm layer's contacts), as `record:<id>` beside the user ids. Those are kept in `records_person_refs`, are listed only (never shared, told or reminded), show while that type's app is on for the org, and are named by `GET /api/records/users?ids=` for whoever can open them or a record naming them. `GET /api/records/people/:id/assigned` lists the records naming one. A `communication_channel` field with `single: true` holds at most one address. A field's `searchable` says whether text search (a list's `q`, `records_search`) matches it; without it, text, long text and rich text fields are searched and tags and multi-selects aren't (`RECORDS_SEARCHABLE_KINDS`), and a registered kind follows its `search`. An admin overrides it in the schema builder or with `records_update_field`. A connection to the type itself with `hierarchy: 'parent'` makes it a tree (see Hierarchies).
- `registerRecordFieldExtension(typeKey, owner, fields)` — add fields to a type another layer owns.
- `registerRecordsStorageDriver(driver)` — implement a storage class (hydrate, filter, search, validate, write); `filterOps` / `filterOp` add filter-tree operators of its own (see Lists and filters).
- `registerRecordsClosingHook(fn)` — run when a record closes.
- `registerRecordsRepeatHook(fn)` — run for each record a repeat copies (see Repeat).
- `registerRecordsPatchGuard(fn)` — refuse a PATCH through the record route.
- `registerRecordsVisibilitySource(source)` — another way a caller may see a record; with `editPredicate` it also lets them edit it, and `describe` lists it on the record's share list.
- `registerRecordsFieldFilter(phase, fn)` — rewrite a patch before validation.
- `registerRecordsRefSource(source)` — what a `ref` field's ids point at (see Refs).
- `registerRecordsLinkResolver(fn)` — the in-app path a notification about a record opens; the first resolver to return one wins, else `/records/<type>/<id>`. The views layer opens a record that has a board (something can sit under it) on that board with its details showing.

Client, from a Nuxt app plugin, via `#records`: `registerRecordsDetailPanel` (`placement: 'top'` puts it first in the main column), `registerRecordsTimelineSource` (another stream of entries merged into a record's timeline, such as a feedback item's messages), `registerRecordsComposerMode` (a tab beside the comment box that writes in its own way; it may emit `activate` to bring its tab forward), `registerRecordsInternalComments` (a type's comments read as internal notes: labelled, tinted, with a lock; `closeOption` adds a checkbox beside the note's button that also sets the status, as feedback's "Mark as done"), `registerRecordsConversation` (a type's timeline reads as a conversation: oldest first, entries as cards on a line, field changes as one quiet line, the composer at the end with a switch that remembers its tab per record), `registerRecordsChildrenAction` (a control in the heading of a record's list of children; views puts the subtasks board link there), `registerRecordsFieldWidget` (replace a kind's row on the detail page), `registerRecordsFieldKindSettings` (extra schema-builder inputs for a kind), `registerRecordsSettingsSection`, `registerRecordsTypeRoute` (give a type its own home, e.g. contacts under `/crm/contacts`). `#records/client` exports the client field settings, formatters and badge colors; `ListView` / `DetailView` components render any type. `DetailView` exposes `refresh()` for a page that changes the record through its own routes, and takes `backTo` / `backLabel`, `timelineFirst` (the timeline before the fields on a narrow screen) and `hideStatusBadge`. A page that gives a type its own home can keep the list's filter itself: `ListView`'s `where` (the URL's `?where=` is ignored while it's given), `filterModal` (`{ named, name, saveAsLabel }`: a Name field at the top of the builder that follows the first rule until typed in, and a second save button), the builder's saves as `filterSave` / `filterSaveAs` (filter, name), and a `below-filters` slot with `{ fields, openFilter }` under the search bar. crm's saved contact filters are built on them.

## Registered field kinds

A layer can add a field kind whose value is one JSON value in `records_entries.data`, like a number or a date: money, a rating, a duration. The dev layer's money kind (`layers/dev/records-money/`) is a worked example.

- **Shared** (client and server, `registerRecordsFieldKind` from `#records`): `key` (`<layer id>.<name>`), `label` and `icon` for the schema builder, `compare` (`{ path?, as: 'text' | 'number' | 'date' }`: the part of the value to sort and compare on, and which filter operators the kind offers; without it the kind sorts by nothing and filters only by empty), `search` (`{ path?, default? }`: the part of the value text search matches, and whether its fields are searched unless set otherwise; without it search never matches the kind), `format` (the value as text in cells, cards and the timeline), optional `filterOps`, and `adminCreatable` (offered in the schema builder and `records_add_field`).
- **Server** (`registerRecordsFieldKindServer` from `#records/server`): the zod `schema` every write goes through (a 400 on bad input; `records_list_types` gives agents its JSON Schema as `valueSchema`), an optional `check` against the field's `settings`, `validateSettings` for the settings a field is created with, and `filterOp` for its own operators.
- **Client** (`registerRecordsFieldKindComponents` from `#records`): an `input` that edits a value on the detail page and in the create modal (`field`, `modelValue` and `disabled` props; emits `update:modelValue` as the value changes and `commit` once it settles; leaves Enter to the surrounding form), and an optional read-only `view`. `registerRecordsFieldKindSettings` adds schema-builder inputs, sent as the field's `settings`.

Widen `RecordsFieldKindRegistry` with `declare module '#records'` so manifest fields of the kind type their values. When the layer that provides a kind isn't loaded, its fields still list and read their stored values, and every write, filter and sort on them is refused with a 400 naming the kind. Views can't group by a registered kind, and a view's own fields stay on the built-in kinds.

## Visibility

Without `<type>.view_all`, a caller sees records they created, records shared with them, records naming them in an access-granting people field (`grantsAccess`: task's assignee, contacts' assigned to, any people field an admin added), and whatever registered visibility sources grant — the views layer grants the cards of hand-picked views the caller can open, and edit on them at 'edit' — for types whose `boardsGrantVisibility` isn't false. On a type with a hierarchy, seeing a record by any of those also shows everything under it. Other people fields only record who's involved. Anyone who holds the type's read and can see a record can comment on it. A comment is Markdown, like a rich text field, and its images are files kept with the comment, as a rich text field's are kept with the field, never among the record's attachments ([text-images.ts](server/utils/text-images.ts)).

Naming someone in an access-granting field who can't otherwise see the record shares it with them, so writes a person makes ask first: the record routes refuse such a write with a 409 whose `data.code` is `records.share_confirmation` (with the people it names) until it's resent with `confirmShare: true`, and the MCP write tools want `share: true`. `applyFieldPatch(…, { sharing: 'ask' | 'confirmed' })` and `requireShareConfirmation` do the check for other layers; system writes leave it out. In the UI, `useRecordsShareConfirm()` asks and resends.

## Notifications

A person's write that newly mentions someone in a rich text field ("@" in a task's description) tells them the same way ("Jane mentioned you on a task"), but only if they can already open the record: a mention never shares it. A person's write that newly names someone in an access-granting people field (a task's assignee, a contact's assigned to) tells them, in the app and by email: "Jane assigned you a task", linking to the record (on its board when the views layer is on, see `registerRecordsLinkResolver`). The writer is never told about their own change, and system writes (no `sharing` option) send nothing.

## Permissions

`records.access` gates the app. Types without their own namespace share `records.entries.{read,create,update,delete,share,view_all}`; the per-type evaluator (`resolveTypePermission`) layers direct user grants, per-type role rows and per-type team rows (`config.teamGrants`, which only add) on top. `records.schema.manage` gates the schema builder; `records.read` / `records.write` say what connected apps may do. Default grants: members get read/create/update/share plus `records.read` / `records.write`; org admins get everything.

## MCP tools

| Tool | Scope |
|---|---|
| `records_list_types`, `records_search`, `records_get`, `records_list_timeline` | `records.read` |
| `records_create`, `records_update` (`share: true` to assign someone who can't see the record yet, or to move a task under one other people can see), `records_close`, `records_add_comment`, `records_update_comment`, `records_delete_comment` (your own comment, or anyone's with the type's delete permission) | `records.write` |
| `records_begin_attachment_upload` (a presigned PUT URL, good for an hour) then `records_complete_attachment_upload` (puts the stored file last on the field): adds a file to an attachments field | `records.write` |
| `records_begin_image_upload` then `records_complete_image_upload` (returns the `![name](attachment:<id>)` markdown for `records_add_comment` or a rich text value in `records_update`): an image shown inside a comment or rich text field, held as the caller's draft until one shows it (a day at most) | `records.write` |
| `records_create_many`, `records_update_many`, `records_close_many`: up to 100 records in one call, which counts once against the MCP write limit. Each record runs in its own savepoint and is reported on its own; a share refusal on any of them saves nothing. | `records.write` |
| `records_create_type`, `records_add_field`, `records_update_field` (options, which statuses close a record, option order), `records_update_type` (label, icon, due-date field) | `records.schema.manage` |

The schema tools tell agents to reuse or extend an existing type before creating one. Admin-created connection fields are forward-only.

## Development

`bun run test -- --project records` from `dev/`.
