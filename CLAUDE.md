# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

AI: "Scaffolding a new app from this repo? Stop — read README.md's Assembly Instructions and follow them. This file is only for maintaining the monorepo itself."

## Repository layout

```
go-saas/                          ← repo root (bun workspace)
├── package.json                  ← workspace root, lists dev + layers
├── bun.lock                      ← single lockfile for the monorepo
├── bunfig.toml                   ← linker = "hoisted" (layers see dev's peer deps)
├── node_modules/                 ← hoisted; layers resolve deps from here
│
├── dev/                          ← maintainer's dev host (used inside this monorepo)
│   ├── layers.ts                 ← LAYERS array (id + pkg per layer) — source of truth for extends:
│   ├── nuxt.config.ts            ← imports LAYERS; extends: derived from it
│   ├── package.json              ← workspace:* deps on each @nuxtinator/* layer (must agree w/ layers.ts)
│   ├── tsconfig.json, eslint.config.mjs
│   ├── public/
│   └── .env, .env.example
│
├── prod/                         ← consumer-starter template (copy-and-trim into a new project)
│   ├── layers.ts                 ← LAYERS array (id + pkg + giget url per layer) — single source of truth
│   ├── nuxt.config.ts            ← imports LAYERS; extends: derived from it
│   ├── package.json              ← workspaces: ["_layers/*"]; NO @nuxtinator/* deps
│   ├── bunfig.toml               ← [install] linker = "hoisted" (required for name-based extends)
│   ├── scripts/sync-layers.ts    ← iterates LAYERS, calls giget for each URL → _layers/<id>/
│   ├── tsconfig.json, .gitignore, public/
│   └── .env.example              ← superset of every layer's env vars (consumer trims)
│
├── site/                         ← public landing page (static HTML/CSS). index.html is generated:
│                                    `bun site/build.ts` after a release or a pitch edit (see site/README.md)
│
└── layers/                       ← all reusable layers (siblings of dev/ and prod/)
    ├── core/                     ← always-on foundation: auth, admin, registries,
    │   └── package.json             #tenant single-mode kernel, RBAC, chrome,
    │                                migrations runner, activity logger, etc.
    │                                deps: bcrypt, jsonwebtoken, s3-lite-client
    │                                peer: nuxt, @nuxt/kit, @nuxt/ui, kysely, postgres, h3, vue
    ├── tenancy/                  ← OPTIONAL multi-tenant: orgs, memberships, RLS,
    │   └── package.json             multi-mode #tenant kernel. peer-deps only.
    ├── mail/                     ← ALWAYS: @nuxtinator/mail, the framework-free mail kernel
    │   └── package.json             (./kernel, ./adapters, ./test). deps: nodemailer, postal-mime.
    │                                Core depends on it; non-Nuxt processes import it directly.
    ├── email-mailgun/            ← retired, empty (replaced by mail)
    ├── oauth/                    ← OPTIONAL OAuth 2.1 server (peer-deps only)
    ├── mcp/                      ← OPTIONAL MCP transport
    │   └── package.json             deps: @modelcontextprotocol/sdk, zod
    ├── dev/                      ← OPTIONAL UI sandbox layer (@nuxtinator/dev — distinct
    │                                from the top-level dev/ host folder above). /kitchen pages.
    └── apps/                     ← per-app feature layers
        ├── calendar/             ← peer-deps only
        ├── kanban/               ← peer-deps only
        ├── messages/             ← deps: dompurify, marked, emoji-mart, croner
        └── videos/               ← deps: fix-webm-duration, mediabunny, uuid
```

### `dev/` vs `prod/` — two hosts, two recipes

Both are Nuxt host shells; they differ in **how they resolve layers**:

- **`dev/`** is a workspace member of this monorepo. Layer selection lives in [dev/layers.ts](dev/layers.ts) — a `LAYERS` array of `{ id, pkg }` entries — and `dev/nuxt.config.ts` derives `extends:` from it. `dev/package.json` separately lists each layer as `"@nuxtinator/<id>": "workspace:*"` so bun symlinks each name into `dev/node_modules/@nuxtinator/<id>/` (the two files must agree — bun needs the explicit dep entry to symlink). Use this for editing layers + host together. Run `bun dev` from `dev/`.
- **`prod/`** is a **standalone starter template** — NOT a workspace member of this monorepo. It uses the consumer recipe: `workspaces: ["_layers/*"]`, a `sync-layers` script that fetches each chosen layer from a giget URL into `_layers/<id>/`, `bunfig.toml linker = "hoisted"` for name-based resolution. When someone starts a new project on nuxtinator, they copy `prod/` (via `bunx giget github:Nuxtinator/nuxtinator/prod#master . --force` — the `#master` ref is required because giget defaults to `main` but this repo's default branch is `master`), trim it to their selected layers, and run `bun run setup`. `prod/` is what the README's Assembly Instructions point to.

Two `dev` names exist (the top-level `dev/` host folder and the `layers/dev/` `@nuxtinator/dev` sandbox layer) and they're distinct things. Context (path vs. package name) disambiguates.

Every layer has its own `package.json` declaring exactly what it imports. The `name` is `@nuxtinator/<id>` and the package exposes its config via `exports: { ".": "./nuxt.config.ts" }`. Cross-layer deps are declared as `"*"` in `optionalDependencies` (e.g. `"@nuxtinator/core": "*"`) — not `workspace:*`, which resolves only inside this monorepo and breaks a consumer's standalone install. A layer that needs another layer loaded, or a minimum version of it, declares that in `"nuxtinator": { "requires": { "@nuxtinator/core": ">=2.2.0" } }` — read by `layers:update`, core's build check and `bun run release` (see [documentation/layers.md](documentation/layers.md#requiring-other-layers)). Layer-private deps (no other layer needs them, no shared runtime state) go in `dependencies`. Framework/DB singletons that must resolve to a single instance (`nuxt`, `@nuxt/kit`, `@nuxt/ui`, `kysely`, `kysely-postgres-js`, `postgres`, `h3`, `vue`, `tailwindcss`) go in `peerDependencies` so they resolve to host's installed copy. Don't add a `main` field to layer package.json files — Nuxt generates `/// <reference types="@nuxtinator/<id>" />` and TS would resolve through `main`, breaking the typecheck. `exports` is fine.

Run dev/build from `dev/`:

```
cd dev
bun dev          # start dev server (runs migrations on boot via Nitro plugin)
bun run build    # production build
bun run preview  # preview built app
bun run lint     # eslint
bun run typecheck  # vue-tsc / nuxt typecheck, layer tests, seeds, scripts and mcp folders included
```

From the repo root, `bun run typecheck:consumer` typechecks the layers as a host sees them: copied into `_layers/` of a throwaway `prod/`, on freshly resolved dependencies, once with tenancy and once without. Run it after changing layer code. CI ([typecheck.yml](.github/workflows/typecheck.yml)) runs both typechecks on every PR and weekly, and `bun run release` refuses to tag while the consumer one fails.

Dev server defaults to port **2080**.

### Layer source resolution

[dev/layers.ts](dev/layers.ts) holds a `LAYERS` array (one `{ id, pkg }` entry per layer); [dev/nuxt.config.ts](dev/nuxt.config.ts) imports it and derives `extends: LAYERS.map(l => layer(l.pkg))`. A tiny `layer()` helper lets a single layer be redirected to a local checkout via an env var; otherwise the package name is passed through and Nuxt resolves it via standard node module resolution against `node_modules/`:

```ts
function layer(pkg: string): string {
  // @nuxtinator/messages → NUXTINATOR_MESSAGES_PATH
  const envKey = pkg.replace(/^@/, '').replace(/[/-]/g, '_').toUpperCase() + '_PATH'
  return process.env[envKey] || pkg
}
```

Layers can arrive in `node_modules/@nuxtinator/<id>/` from three sources, same path on disk, same `extends:` line:

- **Workspace symlink** in this repo (`"@nuxtinator/core": "workspace:*"` in `dev/package.json`).
- **npm tarball** once published.
- **Git URL** in a downstream project's `package.json` deps (`"github:org/repo#ref"`) when a layer lives in its own repo.

Cross-layer name resolution works automatically because each layer's `package.json` declares its own deps — when `@nuxtinator/messages` imports from `@nuxtinator/core`, node module resolution walks up from the messages package and finds core wherever bun/npm/git put it.

**Per-layer local override.** Two ways to point a single layer at a sibling checkout without changing committed config:

- **Env var** — set `NUXTINATOR_<ID>_PATH` in `dev/.env` (id uppercased, hyphens become underscores), e.g. `NUXTINATOR_MESSAGES_PATH=../../scratch/messages-experiment`. The `layer()` helper reads it and returns the path instead of the package name.
- **`bun link`** — run `bun link` in a sibling repo, then `bun link @nuxtinator/messages` in this one. Symlinks the sibling into `node_modules/@nuxtinator/messages/` until the next `bun install`.

## High-level architecture

This repo is **a host shell + a stack of layers** wired through Nuxt's `extends:`. The host (`dev/`) is project-specific (config, branding, page overrides). All reusable code lives in `layers/`. New projects copy the layers they need and write their own thin host.

### Layer roles

| Layer | Role | Always on? |
|---|---|---|
| `core` | Auth, admin, profile pages; 6 runtime registries; #tenant single-mode kernel; RBAC; activity logger; rate limiter; secret crypto; storage; slug; migrations runner; bootstrap-admin script; launcher chrome (AppRail, AppSidebar, layouts, composables). | yes |
| `tenancy` | Multi-tenant: orgs, memberships, org_apps, org_role_overrides, RLS, BYPASSRLS adminDb, OrgSwitcher, /admin/orgs UI, multi-mode #tenant kernel that overrides core's. | optional |
| `mail` | The mail kernel package: streams, sending-domain resolution, outbox, suppressions, inbound dispatch, provider events, and the Mailgun/SES/SendGrid/Cloudflare adapters. Framework-free; core wraps it. | yes |
| `oauth` | OAuth 2.1 issuer (token, consent, admin endpoints). | optional |
| `mcp` | MCP server transport (depends on oauth). | optional |
| `dev` | UI sandboxes (e.g. `/kitchen`). | optional |
| `apps/<id>` | Per-app feature: pages + routes + perms + migrations. | per-project choice |

### Layer auto-discovery escape

Nuxt 4 auto-discovers any direct child of `dev/layers/*` (regardless of `extends:`). To keep `tenancy` truly optional, all layers live at `<repo>/layers/` (siblings of `dev/`, not under `dev/layers/`), so the auto-glob doesn't see them. Each layer is loaded only via an explicit `layer('<name>')` entry in `extends:`. Comment out a line to remove that layer. Adding a layer also requires adding `"layers/<name>"` (or `"layers/apps/<name>"`) to the `workspaces` array in the root `package.json`.

### The `#tenant` kernel

App layers and host code import tenancy helpers from two aliases:

- `#tenant` — client composables (`useActiveOrg`, `useMaybeActiveOrg`, `getActiveSlug`, `useTenantFetch`)
- `#tenant/server` — server helpers (`defineTenantHandler`, `withOrgContext`, `requireOperatorAdmin`, `runInOrgTransaction`, `encodeFlowOrg`/`decodeFlowOrg`)

Two implementations swap based on whether the tenancy layer is loaded:

- **Single mode** (default, in [layers/core/tenant-kernel/{client,server}.ts](layers/core/tenant-kernel/)). Registered by [layers/core/modules/tenant-kernel.ts](layers/core/modules/tenant-kernel.ts) only if no other module set the alias. `defineTenantHandler` does `requireAuth` + transaction; no GUC, no app-enable check. `useActiveOrg().slug.value` is always `null`.
- **Multi mode** (provided by `layers/tenancy/`, in `layers/tenancy/{app,server}/utils/tenant.ts`). Registered first by `layers/tenancy/modules/tenant-kernel.ts` (unconditionally); the host fallback yields. `defineTenantHandler` reads org from `event.context.orgSlug` (set by tenancy Nitro middleware), opens a transaction, runs `SET LOCAL app.current_org` (and `app.current_user`, the caller) inside it, runs the handler. The GUC is **only** set inside the handler's transaction.

### The `#core` alias

Cross-layer imports of core utilities use `#core/...` (resolved by [layers/core/nuxt.config.ts](layers/core/nuxt.config.ts)) so paths don't depend on whether the importing layer sits next to or under the host:

```ts
import { db } from '#core/server/utils/database'
import { requireAuth } from '#core/server/utils/auth'
import { PERMISSION_META } from '#core/app/utils/permissions'
```

### The `#email` alias

Auth/notification code imports email helpers from `#email`:

```ts
import { sendTemplateEmail } from '#email'
```

Core points `#email` at [layers/core/email-kernel/email.ts](layers/core/email-kernel/email.ts), which renders core's templates and sends through the mail kernel: password reset and verification mail, and the notice that an account's email changed, on the `account` stream (skips suppressions), everything else on `system`. It returns true when the mail was sent or queued. Code that needs more (Reply-To, threading, attachments, its own stream, the send result) uses `sendMail` / `enqueueMail` from `#core/server/utils/mail` directly. A layer's own system notices get the site's or org's email look (`app.config` `email`, then host and org settings) from `renderSystemEmailFor(orgId, input)` in `#core/server/utils/email-look`. A host replaces the layout of every system email with `registerEmailLayout` (`#core/server/utils/email-layout`) and a template's wording with `registerEmailTemplate` (`#core/server/utils/email-templates`), both from a Nitro plugin (see [documentation/layers.md](documentation/layers.md#mail)).

### Mail

The mail kernel (`@nuxtinator/mail`, [layers/mail/](layers/mail/)) takes a Kysely instance and plain objects; core builds the one instance in [plugins/mail.ts](layers/core/server/plugins/mail.ts) after every plugin has run and migrations have finished. Layers register from their Nitro plugins through [#core/server/utils/mail](layers/core/server/utils/mail.ts): `registerMailStream`, `registerMailProvider`, `registerInboundHandler`, `registerMailEventHandler`, `registerSendGuard`. Registering after the build throws. Sends: `sendMail(m)` (never inside a transaction) or `enqueueMail(tx, m)` (outbox row in the caller's transaction, first attempt right after commit). Mail settings come from the runtime environment, never `runtimeConfig`. Admin UI: `/admin/email` (host) and `/@<slug>/settings/email` (orgs, `org.mail.manage`). The mail tables have no RLS (handlers filter by `org_id`). Full guide: [documentation/layers.md](documentation/layers.md#mail).

### Translations (i18n)

Core loads `@nuxtjs/i18n` once ([layers/core/nuxt.config.ts](layers/core/nuxt.config.ts)): `no_prefix` strategy (URLs never change, so tenancy's `/@:orgSlug` aliases aren't multiplied), default locale `en`, browser detection with the choice remembered in the `i18n_locale` cookie. Missing keys fall back to English without console warnings ([layers/core/i18n/i18n.config.ts](layers/core/i18n/i18n.config.ts)), so a layer may translate only part of its strings. Nuxt UI's own strings and `<html lang/dir>` follow the active locale ([layers/core/app/app.vue](layers/core/app/app.vue)).

Translation is opt-in per layer. A layer that wants it:

1. Declares its locales in its own `nuxt.config.ts` (no `modules:` entry needed):
   ```ts
   i18n: {
     locales: [
       { code: 'en', file: 'en.json' },
       { code: 'fr', language: 'fr', name: 'Français', file: 'fr.json' }
     ]
   }
   ```
2. Ships the files at `<layer>/i18n/locales/<file>`, with every key under the layer id (`{ "people-groups": { "fields": { "bible_status": "…" } } }`).
3. Uses `$t('<layerId>.…')` / `useI18n()` in its components, and places `<LocaleSwitcher />` (core) wherever it wants the picker. The switcher hides itself when only one locale exists.

The module merges locales and messages across all layers by locale code; the host's files win over a layer's. The picker lists the union of every layer's locales. Worked example: [layers/dev/i18n/](layers/dev/i18n/) + `/kitchen-i18n`. Core's own UI, the server-registered labels (apps/nav/admin-section titles), and emails are not translated.

### Layer wiring (dev/nuxt.config.ts)

[dev/nuxt.config.ts](dev/nuxt.config.ts) does three layer-related things worth knowing about:

1. **`stripLayerTsconfigs()`** runs before modules — layers extracted from full Nuxt projects sometimes ship a `tsconfig.json` that references `./.nuxt/tsconfig.*.json` (only generated when the layer is opened standalone). Vite's tsconfig walker would crash; the cleanup deletes them.
2. **`extends:`** lists every layer in load order. `core` first (lowest priority — gets overridden by other layers and host); `tenancy` next (multi-mode kernel overrides core's single-mode); then `mail`, oauth, mcp, app layers, dev.
3. **The host has no modules of its own** — `migrations`, `tenant-kernel`, and `email-kernel` modules all live in `layers/core/nuxt.config.ts`.

### The seven runtime registries (core owns)

Every app layer feeds the host through seven in-process registries in [layers/core/server/utils/](layers/core/server/utils/) at boot via a Nitro plugin:

| Registry | File | Function |
|---|---|---|
| Permissions (runtime) | [permissions-registry.ts](layers/core/server/utils/permissions-registry.ts) | `registerPermissions(perms, meta?)` |
| Default grants | [default-grants-registry.ts](layers/core/server/utils/default-grants-registry.ts) | `registerDefaultGrants(appId, { admin, member })` |
| App static roles | [roles-registry.ts](layers/core/server/utils/roles-registry.ts) | `registerStaticRole(...)` |
| Launcher tiles | [app-registry.ts](layers/core/server/utils/app-registry.ts) | `registerApp(...)` |
| In-app nav items | [nav-registry.ts](layers/core/server/utils/nav-registry.ts) | `registerNavItem(...)` |
| Rail entries | [rail-registry.ts](layers/core/server/utils/rail-registry.ts) | `registerRailItem(...)` |
| Admin shell sections | [admin-section-registry.ts](layers/core/server/utils/admin-section-registry.ts) | `registerAdminSection(...)` |

Mail has five more, all in [mail.ts](layers/core/server/utils/mail.ts). Core's mail plugin hands them to `createMail` once at boot, so a registration after that throws; register from a Nitro plugin (see [documentation/layers.md](documentation/layers.md#mail)):

| Registry | Function |
|---|---|
| Mail streams | `registerMailStream({ id, label, defaultLocal, orgAssignable?, needsReceive?, userInitiated?, bulk?, queued? })` |
| Inbound handlers | `registerInboundHandler({ id, order, match, handle })` |
| Provider event handlers | `registerMailEventHandler({ id, stream?, types?, handle })` |
| Send guards | `registerSendGuard({ id, check })` |
| Mail providers | `registerMailProvider(provider)`; core registers Mailgun, SES, SendGrid and Cloudflare itself |

The host bridges these to the client via auth-gated, permission-filtered endpoints (`/api/_apps`, `/api/_nav`, `/api/_admin-sections`) consumed by composables (`useApps`, `useAppNav`, `useAdminSections`). Core's own admin sections are registered the same way — see [layers/core/server/plugins/register-host-admin.ts](layers/core/server/plugins/register-host-admin.ts). Rail items ride along in the app feeds (`rail` on each app entry). A host changes how an installed app is presented with `configureApp(id, { title, icon, order, category, defaultStatus })`, and sets the rail's behaviour under `rail` in its `app.config.ts` (see [documentation/layers.md](documentation/layers.md#the-app-rail)). Org apps are grouped under categories (`registerApp({ category })`; core ships `people`, `work`, `tools`, plus `more`), which an org rearranges on its Apps settings page (see [documentation/layers.md](documentation/layers.md#app-categories)).

Two more core registries act on requests rather than the launcher:

| Registry | File | Function |
|---|---|---|
| Cross-origin writes | [cross-origin-registry.ts](layers/core/server/utils/cross-origin-registry.ts) | `registerCrossOriginWrite(...patterns)`: paths the [origin check](#other-notable-bits) lets through |
| Org slug and name rules | [org-rules-registry.ts](layers/core/server/utils/org-rules-registry.ts) | `registerOrgSlugRule(rule)`, `registerOrgNameRule(rule)`: a host's extra rules, run by the tenancy routes that create or rename an org |

### Permissions: compile-time + runtime

Two parallel permission stores you must keep in sync:

- **Compile-time** — the open `PermissionRegistry` interface in [layers/core/app/utils/permissions.ts](layers/core/app/utils/permissions.ts). Each app layer adds keys via `declare module '#permissions'` so `Permission` widens automatically.
- **Runtime** — the `_layerPerms` Set in [layers/core/server/utils/permissions-registry.ts](layers/core/server/utils/permissions-registry.ts), populated when each layer's Nitro plugin calls `registerPermissions(...)`.

Core itself ships **no** permissions — operator-admin authority is the `users.is_admin` boolean (no permission slug), checked via `requireOperatorAdmin(event)` from [layers/core/tenant-kernel/server.ts](layers/core/tenant-kernel/server.ts). The tenancy layer adds `org.*` permissions when loaded.

Code that checks permissions calls `isRegisteredPermission()` / `getAllPermissions()` — it never reads the static `PERMISSIONS` array directly, so layer contributions are always included. The `admin` role name is special-cased in [rbac.ts](layers/core/server/utils/rbac.ts) `getRolePermissions` to union every registered permission, minus any a host withholds with `withholdFromAdmin` ([permissions-registry.ts](layers/core/server/utils/permissions-registry.ts)).

Use granular permissions (e.g. `mail.read`, `mail.write`) not coarse ones (`mail.manage`) — the same vocabulary is shared with OAuth scopes.

### Settings pattern: `defineSettings`

Every setting that combines code-declared defaults with DB-stored overrides goes through [layers/core/server/utils/settings.ts](layers/core/server/utils/settings.ts) → `defineSettings({...})`. Don't hand-roll the merge — one pattern, one read shape, one fallback rule across the whole app. Inspired by Disciple.Tools' `get_post_field_settings` (registry/template defaults → `apply_filters` → DB customizations → merged result).

The merge is always registry-first: code is the source of truth for *what exists*, the DB is the source of truth for *what was overridden*. An entry that exists in code but has no DB row still appears (with declared defaults). An entry that exists in the DB but not in code is an orphan — surfaced only if the caller opts in via `includeOrphans` (host-admin pages do; per-org filters don't).

A spec has five fields:

```ts
defineSettings<TDefault, TOverride, TResult>({
  loadDefaults: (tx, ctx) => TDefault[]            // usually wraps a registry
  loadOverrides: (tx, ctx) => Map<string, TOverride>  // DB read keyed by id
  keyOf: (d: TDefault) => string                   // join key — `id` for apps, `key` for roles
  merge: (default, override) => TResult            // both optional; called once per default + once per orphan
  includeOrphans?: boolean                         // default false
})
```

Returns `(tx, ctx?) => Promise<TResult[]>`. Compose for multi-tier merges (catalog overlay + per-org overlay): `loadDefaults` of the outer spec calls the inner reader. See [layers/tenancy/server/utils/app-settings.ts](layers/tenancy/server/utils/app-settings.ts) for the canonical example — `getOrgApps` stacks on top of `getApps`.

Live examples:
- Apps catalog (host view): [layers/core/server/utils/app-settings.ts](layers/core/server/utils/app-settings.ts) — `getApps`
- Apps catalog (per-org view): [layers/tenancy/server/utils/app-settings.ts](layers/tenancy/server/utils/app-settings.ts) — `getOrgApps`

When adding a new settings surface (e.g. custom roles, per-org branding, host-level feature flags): write a `<thing>-settings.ts` file with one `defineSettings` call, export the reader, and have endpoints call it. Don't put the DB read in the endpoint; don't do the merge inline.

### Personal apps (user-scoped layers)

An app layer whose data belongs to each user instead of an org registers with `registerApp({ scope: 'user', permissions: [...] })` and maps its id to its path under `runtimeConfig.public.personalApps` in its own `nuxt.config.ts`. Same behaviour in single and multi mode ([layers/core/server/utils/personal-apps.ts](layers/core/server/utils/personal-apps.ts)):

- **Access is per user, not per org.** `apps.status` `'default'` = every signed-in user; `'available'`/`'host_controlled'` = only users with a `user_apps` grant (host admin sets it on `/admin/users` or in an invite, via `invite_apps`) or in a host group listed in `app_groups` (`/admin/apps` → Users); `'admins'` = host admins only. While the app is on, the user holds every permission in `permissions`; roles grant nothing. Personal apps never appear in org feeds, `org_apps` or org settings.
- **Groups** ([groups.ts](layers/core/server/utils/groups.ts), `/admin/groups`) are named sets of users: host groups (`org_id` NULL) or an org's. The group mode (host groups: host setting `core:group_mode`, default `audiences`; an org's groups: org setting `core:org_group_mode`, default `teams`) decides whether members see each other (`teams`) or groups only gate apps (`audiences`). The group tables have no RLS; handlers decide who sees membership. A layer that limits content to a group registers a lister with `registerGroupUsage` (`registerTeamContainer` does it for you), which blocks deleting the group or switching to audiences while it's in use.
- **Handlers** use `withUserPermission(event, { appId }, perm, fn)` / `withUserContext` / `defineUserHandler` from `#core/server/utils/personal-apps`; these also accept an OAuth bearer token (see [OAuth tokens on app routes](#oauth-tokens-on-app-routes)). Routes outside them call `runInUserTransaction(userId, { appId }, fn)` after `requireBearerScope`. They 410 when the app isn't on for the caller and set the `app.current_user` GUC — never `app.current_org`.
- **Tables** have no `org_id` and no `_T` migration. RLS keys on `user_id = nullif(current_setting('app.current_user', true), '')::uuid`; sharing policies may widen that but must still reference `app.current_user` (the RLS invariant test enforces it).
- **Pages** live at their bare path in every org: tenancy doesn't double them under `/@:orgSlug` and redirects `/@<slug>/<personal path>` to the bare one. The launcher lists them under "Personal"; their nav comes from `/api/_personal-nav`.
- **Sharing** a personal item with people uses a share table per resource, made by `createShareTable` from `@nuxtinator/core/share-tables` in the app's migration and registered with `registerShareTable`; routes come from `defineShareHandler` and the UI from `<ShareDialog>` ([shares.ts](layers/core/server/utils/shares.ts)). Direct shares go only to known people; anyone else gets a share invite (`invites.kind = 'share'`) by email or single-use link, turned into a share inside the accept transaction.
- `invite.accepted` fires after any invite is accepted, and with `inviteId: null` when an invite to an existing account attaches it directly, for layers that act on it.

### Teams in org apps

An org's groups are managed on `/@<slug>/settings/groups` (`org.groups.manage`) and by host admins from `/admin/orgs`; leaving an org takes a person out of its groups (a `memberships` trigger). In single mode the host groups play this part. Teams grant permissions in one place only: team rows on a record type's Permissions matrix (`config.teamGrants`), which add to what roles give and never take away. Everywhere else roles stay the only permission source.

- **App access by team.** An org app whose `app_groups` list names the org's groups (`/@<slug>/settings/apps` → Groups, `org.apps.manage`; `/admin/apps` → Teams in single mode) opens only for their members. The kernels check it (403) when a handler passes `appId`, and `listUserOrgs({ appId })` and the launcher feeds leave the app out. It never runs in `listOrgScopes`, which has no user. A group on an org app's list can't be deleted (409), since an empty list opens the app to everyone.
- **Content limited to teams.** A table whose rows can be limited (a Feedback project, a Context portfolio) has a `visibility` column (`org` | `teams`) and a `(container_id, group_id)` teams table (or, for one team per row, a `team_id` column, as Videos has), and is registered with `registerTeamContainer` from [team-access.ts](layers/core/server/utils/team-access.ts). It's enforced in app code, not RLS: every member-facing route and MCP tool calls `getTeamScope` once, then `teamVisible` on lists/search/pickers and `assertTeamAccess` (404) on anything loaded by id or slug, passing the container's id for children; moves check both ends; saves go through `setContainerTeams` (save guard included); anything that sends a container's content to people filters with `filterRecipients`. The widget, public bots, jobs and `afterCommit` follow-ups deliberately skip it. Holders of `<app>.all_teams` can turn on "show all teams" (cookie `all-teams-<appId>` or header `X-Show-All-Teams: 1`). Each app tests every by-id route with a caller off the team (404).
- **UI.** `<TeamAccessField>` (who can see it), `<ShowAllTeamsToggle>`, `<GroupsManager>`, `<AppGroupsModal>`, `<GroupAvatar>` (a group's image, icon or initials), and `useTeams(appId)` (`GET /api/teams`).

### OAuth tokens on app routes

`defineTenantHandler` / `withOrgContext` / `withOrgPermission` (both kernels) and the personal-app handlers accept an OAuth access token in `Authorization: Bearer` as well as the session, so one route serves the web and OAuth clients (native apps, MCP clients). Core holds the hook in [bearer-auth.ts](layers/core/server/utils/bearer-auth.ts); the oauth layer registers the token check, and without it a token isn't a sign-in. A native-login session token in the same header stays a session.

- The route must name a permission (`withOrgPermission` / `withUserPermission`) and the token must carry it as a scope; routes that name none refuse tokens with 403.
- A route that names a permission but must never run for a connected app wraps its event in `sessionOnly` from `#core/server/utils/bearer-auth`: `withOrgPermission(sessionOnly(event), { appId }, perm, fn)`. Tokens get the same 403 there; a session, including a native-login one, passes. The inbox uses it for starting an outbound conversation, purging a conversation and clearing a suppression.
- `ctx.perms` is the user's permissions narrowed to the token's scopes, so checks inside a handler respect what the user granted. `ctx.clientId` is the client (null for a session), and the activity log stores it as `client_id`.
- Multi mode takes the org from `X-Active-Org` (or an `/api/o/<slug>/` path), else the user's only org, with the same 404 / 423 / 410 checks; the tenancy middleware skips token requests and the active-org cookie isn't set. Personal apps ignore the org.
- `requireOperatorAdmin` never accepts a token.

### App-layer page paths — write single-tenant shape

App layer pages live at `app/pages/<appId>/...` and routes mount at `server/routes/api/<appId>/...`. App authors do **not** prefix paths with `/@:orgSlug/...`.

In multi-tenant mode the tenancy layer's [pages:extend](layers/tenancy/modules/tenant-pages-extend.ts) Nuxt build hook adds parallel `/@:orgSlug/<path>` route aliases pointing at the same Vue components. The router guard preserves the `@<slug>/` prefix on internal navigation. APIs always live at `/api/<app>/...`; org context travels in an `X-Active-Org` header the layer's fetch interceptor injects.

Tenancy layer's own org-aware admin endpoints live at `/api/o/<slug>/...` (the `o/` prefix is mechanical — Nitro's filesystem router doesn't reliably resolve `@` literals in path segments the way Vue Router does for pages).

### Tenancy layer (optional)

When [layers/tenancy/](layers/tenancy/) is in `extends:`:

- Schema augmentation adds `orgs`, `memberships`, `org_apps`, `org_role_overrides` tables and adds `org_id` columns to `custom_roles` + `activity_logs`.
- Migrations: `tenancy_001_*` through `tenancy_020_*` plus per-app `*_T<NNN>_*.ts` files that retrofit each layer's tenant tables. Core's migrations Nitro plugin discovers `_T<NNN>_` files via `runtimeConfig.tenancyMigrationPaths` (set by the layer's `tenant-migrations` module). In single-tenant deploys those files exist on disk but never run.
- Per-app tenancy migrations call `enableTenantScoping(db, '<table>')` (a helper inlined in each migration to avoid alias-resolution at migration-load time) — adds `org_id NOT NULL DEFAULT current_org_id() REFERENCES orgs(id) ON DELETE CASCADE` plus the missing-safe RLS policy. The `current_org_id()` Postgres function reads the GUC.
- DB role split: `host_admin` (BYPASSRLS, exposed as `adminDb` from `#tenant/admin-db`, used by migrations + `/api/admin/orgs/...` endpoints) and `app_user` (RLS-enforced, the default `db` from [layers/core/server/utils/database.ts](layers/core/server/utils/database.ts)). Every deploy sets both `DATABASE_URL` and `APP_DATABASE_URL`; in single mode the owner role needn't be BYPASSRLS. See [documentation/database-roles.md](documentation/database-roles.md).
- Nitro middleware reads `X-Active-Org` header (or path parameter for `/api/o/<slug>/...` and `/admin/orgs/:id/...` routes) and writes `event.context.{orgId,orgSlug,orgName,orgRoles}`. Does NOT set the GUC — `defineTenantHandler` does that inside its transaction.
- Operator admin (`users.is_admin`) lives in core in both modes. The thing tenancy adds on top is BYPASSRLS for cross-org reach.
- **Isolation invariant:** every row visible inside a tenant transaction belongs to the active org, so `ctx.perms` (the user's permissions in that org) is always checked against that org's rows. RLS policies are therefore exactly `org_id = current org` — never `OR visibility = 'public'` or similar; reach another org's row through `withRecordOrgContext`, which sets the GUC to the row's own org. The one exception is rows with no org, keyed on `app.current_user` (`org_id IS NULL AND user_id = me`): personal-app notifications. Both kernels also set `app.current_user` in org transactions, so a table whose no-org rows must stay out of org views adds `AND current_setting('app.current_org') IS NULL` to that policy (AI usage does). Inside an org, the one user-keyed rule is private videos: restrictive policies, which the invariant test always accepts. [policy-invariant.test.ts](layers/core/tests/rls/policy-invariant.test.ts) enforces this for every layer's migrations (restrictive policies are always allowed, since they only narrow), and core's [rls-guard.ts](layers/core/server/utils/rls-guard.ts) refuses requests in either mode when `db`'s role bypasses RLS.

### Migrations

[layers/core/modules/migrations.ts](layers/core/modules/migrations.ts) (a Nuxt module) walks `nuxt.options._layers` at config time and collects every layer's `migrations/` folder. The Nitro plugin [layers/core/server/plugins/migrations.ts](layers/core/server/plugins/migrations.ts) reads those paths plus the host's own `migrations/` directory and runs Kysely's `Migrator` over the union on boot. Tenancy migrations (filename pattern `*_T<NNN>_*.ts`) are only included when the tenancy layer is loaded; they're prefixed `zzz_` internally to force them to sort after every other layer's regular migrations. Within each phase, migrations from every layer run in one pass sorted by name, so a migration that uses another layer's table must sort after the one that creates or renames it. The record kernel's tables are renamed from `crm_*` to `records_*` by `records_001`: a regular migration touching them must sort after `records_001` (`crm_NNN` sorts before it, so such a change goes in the records layer), and tenancy retrofits written against the old names (`crm_T001`–`T003`) look up whichever name is in place.

Migration filenames must be globally unique across host + all layers. Convention: `<appId>_NNN_<description>.ts` for regular migrations; `<appId>_T<NNN>_<description>.ts` for per-app tenancy retrofits. A migration file keeps its name when it moves to another layer (Kysely tracks migrations by name, not folder), which is how the record kernel's `crm_*` migrations live in the records layer.

**Committed migrations are immutable. Never squash, edit, rename, renumber or delete a migration file once it has been committed** — not even on an unreleased feature branch, and not to "tidy up before release". Every schema change, fix-up or reversal goes in a **new** migration. Kysely tracks migrations by name only, so any database that already ran the old file (another developer's checkout, a branch deploy, a host pinned to a local layer path) never re-runs it and silently misses whatever the rewrite added — e.g. helpinator `ec05e74` folded `008`–`011` into `001`–`007`, leaving existing DBs without `run_heartbeat_at`. Patch-on-patch migration history is fine; a drifted database is not. The one safe edit is a guard that changes nothing for databases that already ran the file (`crm_T001`–`T003` accepting the kernel tables' renamed names). The only exception is a migration that has never left your machine (uncommitted) — and if in doubt, ask.

Database is Postgres via Kysely + `kysely-postgres-js`. Schema composed: core tables in [layers/core/server/database/schema.ts](layers/core/server/database/schema.ts); layers extend the `Database` interface via module augmentation in their own `server/database/schema.d.ts`.

### Other notable bits

- **SSR is off** (`ssr: false`) — this is a SPA.
- The default layout (in core) renders launcher rail + per-app sidebar around all authenticated pages. App-layer pages render their own content.
- Auth is JWT-based; `requireAuth(event)`, `requireOperatorAdmin(event)`, and `defineTenantHandler` from `#tenant/server` are the gatekeepers for server routes.
- **Origin check.** Core's [02.origin-check.ts](layers/core/server/middleware/02.origin-check.ts) answers 403 to any request other than GET, HEAD or OPTIONS that the browser reports as coming from another origin (`Sec-Fetch-Site` other than `same-origin` / `none`; without that header, an `Origin` that isn't `NUXT_PUBLIC_SITE_URL`'s). Requests with neither header and `Authorization: Bearer` requests pass. A route that takes writes from other origins (a webhook, a widget's public API, an OAuth endpoint) is registered from its layer's Nitro plugin with `registerCrossOriginWrite('/path', '/prefix/**')`; register only routes that don't act on the session cookie alone.
- **Security headers.** Core's [01.security-headers.ts](layers/core/server/middleware/01.security-headers.ts) sends `X-Content-Type-Options: nosniff` and `Content-Security-Policy: frame-ancestors 'none'`, plus `Strict-Transport-Security` when the site URL is https. A header a route sets itself wins, so a page meant to be embedded sets its own `Content-Security-Policy` in `routeRules` or in its handler.
- App-id prefix everything — paths, tables, migration names, permissions, components, composables.

## Depending on optional layers

A layer uses another layer's tables, aliases or auto-imports only if it lists that layer in `nuxtinator.requires`, or it also works without it. Tenancy is always optional, so:

- `orgs`, `memberships` and the other tenancy tables exist only in multi mode, and are typed only when tenancy is loaded. Query them behind an `orgId` check and through raw `sql` with a typed result ([org-members.ts](layers/records/server/utils/org-members.ts)), and give single mode its own answer (usually all users). Never `ctx.orgId!`.
- Import tenancy helpers from `#tenant` / `#tenant/server`; the tenancy layer's auto-imports don't exist in single mode.
- MCP tools of a layer that doesn't require `mcp` live in its `mcp/` folder and are registered by a module that checks for the `#mcp-layer` alias ([crm-mcp.ts](layers/apps/crm/modules/crm-mcp.ts)).

## Conventions for cross-layer imports

| Symbol | Import from |
|---|---|
| Tenant context (server) | `#tenant/server` |
| Tenant composables (client) | `#tenant` |
| Email | `#email` |
| Core utilities (server-side) | `#core/server/utils/<name>` |
| Core utilities (client-side) | `#core/app/utils/<name>` |
| Core schema types | `#core/server/database/schema` |
| Core composables/components | auto-imported (no explicit import needed) |
| Permission interface (`#permissions`) | `#permissions` |

## User instruction reminders

- Before any UI work, read [layers/core/DESIGN.md](layers/core/DESIGN.md) and follow it; when working on a feature, also read its entries in [documentation/ux-feature-decisions.md](documentation/ux-feature-decisions.md). When a UI decision is made or reversed, record it, with the reasoning and what was rejected, in one of two files:
  - [documentation/ui-style-decisions.md](documentation/ui-style-decisions.md) for style that holds on any page: colors, tokens, surfaces, containers, chrome, help text, settings-page patterns, core controls. Update its rule in DESIGN.md too.
  - [documentation/ux-feature-decisions.md](documentation/ux-feature-decisions.md) for how one feature works (views, records, teams, email admin, …), naming the components it's built from. DESIGN.md gets a rule only when other pages should follow it.
  The test: if the decision would hold on a page unrelated to the feature where it came up, it's style.
- App-layer pages live at `app/pages/<appId>/...`. Don't write them with org-slug prefixes — the tenancy layer adds those automatically when loaded.
- Layer code that touches the database imports `db` from `#core/server/utils/database`. Only the tenancy layer imports `adminDb` (via `#tenant/admin-db`); doing so from outside that layer is a tenancy contract violation.
- Server route handlers that need user identity / permissions use `defineTenantHandler` from `#tenant/server`. In single mode it's just `requireAuth` + a transaction; in multi mode it adds the org context.
- Run dev/build/test commands from `dev/`, not from the repo root.
- Never squash, edit, rename or delete a committed migration — add a new one (see [Migrations](#migrations)).
- Use comments sparingly, in code and specs alike. When one is warranted, keep it to one or two lines saying what the code does and why it's needed. Write it for a reader who knows nothing of the edit: describe the code as it is now, never the change that produced it (no old behavior, nothing "added", "removed", "moved", "now" or "intentionally"), and leave out background and the story of how a bug was found. If a comment needs a paragraph, make the code clearer instead.
