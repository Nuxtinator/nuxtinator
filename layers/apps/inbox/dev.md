# Inbox layer — maintainer notes

Working doc for sessions building out `@nuxtinator/inbox`. [README.md](README.md) is the
consumer-facing overview (mail domain setup lives there). The layer is built on the CRM
layer's channel kernel; the build backlog lives in [PLAN.md](PLAN.md) and the decision
record in the repo's session logs.

## What this layer is

A two-way shared email inbox: the mail kernel's inbound handler in, a queued send sweep out, a
3-pane triage UI. Conversations key on `crm_channels` — the CRM address registry —
never on contact records: an inbound sender gets history before (and whether or not)
they ever become a contact. First app-layer→app-layer dependency in the monorepo
(`@nuxtinator/crm` and `@nuxtinator/records` in optionalDependencies; channel and
consent services via `#crm/server`, record services via `#records/server`).

## Decision log (what we chose and why)

**Channel-keyed conversations.** `inbox_conversations.channel_id → crm_channels`, NOT
NULL, ON DELETE **NO ACTION** (not RESTRICT: an org deletion cascades into
crm_channels and inbox_conversations along independent FK paths, and RESTRICT's
immediate per-row check trips on whichever cascades second; NO ACTION defers to
statement end). **Threading is channel-strict** (the same person writing from a second
address forks a new conversation), and **contact deletion does not delete threads**
(registry semantics). `counterparty_name` is
denormalized onto the conversation so the hot list query never joins crm tables;
linked-contact chips resolve per detail view, gated on
`resolveTypePermission(tx, ctx, 'contacts', 'read')`.

**The message row IS the send job.** No jobs table: outbound rows sit at status
`queued` with `attempts`/`next_attempt_at`; a croner sweep
([server/plugins/inbox-send-sweep.ts](server/plugins/inbox-send-sweep.ts), cadence
`INBOX_SEND_SWEEP_SECONDS`) claims each due row with an atomic queued→sent UPDATE
(`inboxClaimForSend`) **before** the provider call. Confirmed provider failure →
release with exponential backoff (or `failed` at 3 attempts); crash mid-send (or a
kernel `unknown`) leaves it `sent` without an id — **at-most-once**. Sends go through
core's `sendMail` on the `inbox` stream (not queued: this sweep is the retry loop) with
the row id as `ref`; `no_sender` returns the row to the queue on hold, `suppressed` /
`refused` fail it. `markSent` stores the Message-Id the kernel sent with in
`provider_message_id` and `email_message_id` so contact replies thread back.

**CRM plumbing activated here.** DKIM/DMARC-authenticated inbound ⇒
`markChannelVerified` (the ONLY thing that ever verifies a channel — delivery events
never do). "Authenticated" is the mail kernel's `isAuthenticated(mail)`: the receiving
provider's verdict, or the kernel's own DKIM check of the raw message. The inbox reads
no authentication header itself. Bounces and complaints land on the mail kernel's suppression list (CRM's
`isSuppressed` includes it); CRM's own event handler turns `unsubscribed` into
`revokeConsent({userId: null}, …)` for the purposes mapped to the mail's stream
(`marketing` by default). The inbox's event handler
(`inbox:delivery`, [inbox-delivery.ts](server/utils/inbox-delivery.ts)) only flips
message state by `ref` in the event's org scope. Outbound gate is
**`isSuppressed()` only, never `canSend()`**: consent must not block 1:1
conversational replies (a bounce stops sends; a marketing unsubscribe doesn't).

**Inbound org routing** (no session; [inbox-inbound.ts](server/utils/inbox-inbound.ts)):
reply-token mail resolves O(1) via `withRecordOrgContext` on `reply_token` (which is why
the token unique is deliberately **global** even in multi mode — 80 random bits can't
collide); tokenless new mail goes to the org owning the receiving domain the kernel
matched, else on a host domain to the slug's org (`INBOX_SLUG_ADDRESSES`) or the
single-mode inbox; anything else is dropped. The mail domain and contact address are
derived from `resolveMailSender('inbox', org)` on every settings read, never stored.
Settings live in **core_settings** (namespace `inbox`, keys `contact_local` /
`auto_ack_enabled` / …; code defaults registered in
[server/plugins/register-inbox.ts](server/plugins/register-inbox.ts)).

**Durability choreography (inbound).** tx A: dedupe by Message-Id (or a synthesized
sha256 stand-in) → thread → insert the claim row (bare ON CONFLICT). phase B (no tx):
attachments + raw MIME to S3; failure DELETES the claim row and returns `'retry'`
(the webhook 503s) so the provider's retry re-runs persistence (the committed conversation shell is reused —
`inboxGetRecentEmptyForChannel`, 24h window — so retries converge). tx C: side
effects (statuses, verification, notifications). A crash between B and C loses side
effects but never duplicates. Don't "fix" this into double-sending.

**Sender classification.** `contact` = new conversation, or sender channel ===
conversation channel. Everything else that reached a thread (valid token, wrong From)
is `held`: message status `held` + `needs_review` flag. **Held messages are never
reply anchors** — `inboxGetLastInbound` filters to `status='received'`, so replying
can't redirect staff mail (or the quoted history) to an intruder. There is no staff
reply-by-email path at all in v1 (deferred with the signed-address scheme).

**Anti-backscatter.** Courtesy mail (auto-ack for brand-new conversations, held-sender
notice) is post-commit fire-and-forget with RFC 3834 autoReply headers, and only to
authenticated senders that aren't themselves auto-responders. Vacation auto-replies
close the conversation quietly (never re-open, flag, or notify). `bounce+*@` recipients
are dropped (RFC 3834 responders reply to the Return-Path).

**Permissions: two slugs.** `inbox.access` (open, read, triage) and `inbox.send`
(compose/reply, spam blocklist — a sender-level verdict, not mere triage). Default
grants: admin everything, member nothing (staff tool; grant via role or per-user
grants). Staff alerts ride core `createNotification` — assignee gets
`email:'immediate'`, unassigned mail is a bell-only broadcast to inbox.access holders.

**Spam ≠ suppression.** The blocklist ([inbox_blocked_senders](migrations/inbox_001_create_tables.ts))
is an inbound routing verdict keyed by channel id; `crm_channel_suppressions` is
outbound deliverability truth. Marking spam blocklists the sender + closes all their
threads; further mail files into the spam thread silently. Unblocking reopens them as
`closed` (the triage queue must not flood).

## Table inventory (4)

`inbox_conversations` (channel FK, reply_token, needs_review, counterparty_name,
last_message denorms) · `inbox_messages` (direction CHECK — the only CHECK; statuses
`draft|queued|sent|delivered|failed|received|held` zod-owned; email_message_id partial
unique **rebuilt org-leading in T002**; queue bookkeeping columns) ·
`inbox_attachments` · `inbox_blocked_senders` (unique(channel_id), org-bound through
the FK — no T-rescope).

Migration rules: same as crm (`inbox_NNN_*` / `inbox_TNNN_*`, no org_id in regular
files, bare ON CONFLICT only — the dedupe index shape differs between modes).

## Hard-won gotchas (do not relearn)

1. **New server files need a dev-server restart.** Nitro's dev plugin/route scan does
   not reliably pick up files created after boot — plugins silently don't run (the
   apps-catalog seeder logging N apps is the tell). Restart `bun dev` after adding
   `server/plugins/*` or `server/routes/*` files.
2. Everything rides a scope transaction: kernel functions take `tx` and never import
   `db`; the ONLY `db`-touching inbox code is
   [inbox-org-routing.ts](server/utils/inbox-org-routing.ts) (scope iteration copies of
   core's file-private helpers) used by webhooks + the sweep.
3. The send sweep's advisory-lock key (`INBOX_SEND_SWEEP_LOCK_KEY`) is a committed
   constant, distinct from core's `84100723915584200xx` family. Don't change it
   without coordinating a rolling deploy.
4. Attachments are served ONLY through `/api/inbox/attachments/:id` (auth proxy,
   forced `Content-Disposition: attachment` + octet-stream — stored-XSS defense).
   Never hand the client a raw signed S3 URL: those can't override response headers.
5. Webhook signatures are the mail kernel's and the provider adapter's job; the inbox
   never sees an unverified message.
6. In multi mode without `INBOX_SLUG_ADDRESSES`, tokenless mail to a host domain is
   dropped — an org receives new mail only on its own domain (or its slug address).
7. Tests run the fake mail provider (`MAIL_FAKE_PROVIDER=1`): global setup creates a
   fake-provider account and the host inbox domain on it, and the fixtures sign raw
   MIME / JSON events with its signing key; there is no signature-skip seam. The env
   account is left alone (every project's server rewrites it on boot). The sweep
   runs at 2s in tests via `INBOX_SEND_SWEEP_SECONDS`.
8. reka-ui rejects `''` select-item values — the assignee picker uses the `__none__`
   sentinel (see [Thread.vue](app/components/inbox/Thread.vue)).

## Dev workflow

Run from `dev/`. Local mail lands in Mailpit (http://localhost:8025). Exercise inbound
locally with `MAIL_FAKE_PROVIDER=1`: POST raw MIME to a fake account's inbound URL with
`x-fake-signature` (HMAC-SHA256 of the body with its signing key) and
`x-fake-envelope-to` — the fixture builder in
[tests/helpers/index.ts](tests/helpers/index.ts) is the reference (an
`x-fake-dmarc: pass` request header, the fake provider's own verdict, for the
authenticated path; a header inside the message never authenticates it). Tests: `bun run test -- --project inbox`. The app seeds into the catalog as
`available` — enable it per org (host admin UI or an `org_apps` row).

**Small deliberate choices.** Replies stamp a normalized `Re: ` subject prefix
(standard client threading etiquette). The messages endpoint refuses replies on
`spam` conversations server-side (a guard beats a convention). The AI grounding
static pack builds from the tone guide + per-org reference URLs + KB only (the
layer ships no docs tree; per-org reference URLs cover the need).

## Built after the initial version (see PLAN.md phases)

- **Shared drafts + outbound attachments + inline-image CID pipeline** (Phase 2).
  Deliberate deltas vs the PLAN's composer spec: files **upload eagerly** on pick
  (each binds to the draft immediately; no `pendingFiles` buffer — re-picking adds
  rather than replaces, and a failed pick toasts per file), and inline images use
  **one conversation-less endpoint** (`POST /api/inbox/inline-images`) for both the
  reply composer and the new-email modal instead of a per-conversation route — the
  object key alone identifies the image and access rides the auth proxy.
- **Conversation tags** (Phase 3): per-org palette in core_settings, `tags jsonb` on
  the conversation, rail folders / list chips / picker, cross-status counts + filter.
- **Canned responses** (Phase 4): `inbox_canned_responses` (single-body), CRUD API,
  two-pane manager modal + composer picker.
- **CRM contact-page conversations panel** (Phase 5): a client-side
  `registerCrmDetailPanel` seam in crm (`#crm` alias) + an inbox app plugin; the panel
  lists all threads across a contact's channels with inline quick-reply and
  compose-to-contact; list search now joins CRM record name + sibling channels.
- **Per-user sending identities/signatures** (Phase 6): `inbox_identities` per-org
  table; alias management (admin) vs own-signature (inbox.send); `GET /api/inbox/me`;
  personal From snapshot + signature at queue time; alias-routed inbound auto-assign;
  composer From selector + signature notice + self-service identity editor.
- **Internal notes + activity feed** (Phase 7): `inbox_comments` (plain text,
  keyset-paginated, `edited_at` marker, own-or-admin moderation), @mention notify via an
  explicit id list, a woven "Notes & Activity" tab, and assignee notification enrichment
  (reply-vs-message verb, excerpt, sender, attachment list).
- **Suppression admin + deliverability hardening** (Phase 8): org-wide suppression list
  + admin un-suppress (bypasses CRM's manual-only clear via additive
  `forceClearSuppression`); delivery webhook insert-or-refresh + reason upgrade
  (`recordDeliverySuppression`) + multi-org suppression/unsubscribe fanout.
- **Public contact-form endpoint** (Phase 9): `POST /api/inbox/contact`, API-key-gated
  (the key routes to the org via a scope scan, `contact_form_api_key` setting), plus the
  `#inbox/server` barrel exposing the conversation-creation + channel-claim primitives.
- **S3 lifecycle cleanup** (Phase 2d): GDPR conversation purge
  (`/conversations/:id/purge`, admin) deleting attachments + raw `.eml`, and
  org-offboarding S3 cleanup wired end-to-end: tenancy's
  `DELETE /api/admin/orgs/:orgId` (slug-confirmed, host-admin) emits
  `org.deleted` before the row cascade, and `inbox-org-offboard.ts` subscribes
  to collect + delete the org's attachment and raw-MIME keys.
- **AI drafting + knowledge base + grounding** (Phase 10): consumes the new shared
  `@nuxtinator/ai` layer (Phase 10a — `#ai/server`, OpenRouter, admin model enablement;
  see [../../ai/dev.md](../../ai/dev.md)). Inbox side (10b): `inbox_grounding_documents`
  + `inbox_knowledge_entries` tables (+ `_T006/T007` rescopes), `ai_generated`/`ai_metadata`
  on messages. `draft-reply.post.ts` has two intents — **generate** (preview, no persist,
  for the steer/refine modal) and **save** (persist the reviewed draft verbatim as a shared
  `ai_generated` draft; the `ai_generated=true` DB guard on `inboxUpdateAiDraft` means
  regenerate never clobbers a human draft). Grounding pack = tone guide (code-owned,
  brand-neutral) + reference docs (per-org `grounding_source_urls`, synced by a daily
  per-org scheduler with a distinct advisory lock `...42`) + separate KB block; contact-record
  formatter EXCLUDES channel-storage fields (email/phone — data minimization). Knowledge
  extraction PROPOSES only (PII shield reviewed before save). Registers two `#ai/server`
  features (`inbox.draft`, `inbox.knowledge`). UI: steer/refine modal (text preview + English
  gloss when non-en), add-to-KB modal (auto-suggest + removed-PII alert), two-pane KB manager
  + grounding-refresh, AI badge on messages, reviewer-only AI review panel above the composer,
  all gated on `GET /api/ai/status`. 9 tests (`tests/api/ai-draft.test.ts`). Live generation
  needs `OPENROUTER_API_KEY` (tests use the layer's VITEST stub).

- **Follow-up additions:** nightly
  auto-close of quiet pending threads (`inbox-autoclose.ts` + a `...43` advisory-lock
  cron; per-org `auto_close_days`, 0 = off; held rows and never-sent rows exempt; each
  close logged as a system `inbox_status_changed`; `POST /api/_test/inbox-autoclose`
  drives it under VITEST) · one reply-target resolver (`inbox-reply-target.ts`) shared
  by the send sweep and the detail payload's `replyStatus` (verified + active
  suppression), with Unverified / Not-receiving badges in the header and on a composer
  To line, and Send disabled while a suppression stands · `POST /conversations/bulk`
  (status / assignee / add-tags over ≤100 ids, spam excluded both ways, per-row activity
  log) behind hover-revealed row checkboxes and a sticky bulk bar · the auto-ack carries
  an address-confirmation link for unverified contact-form senders (token on the once
  dormant `crm_channels.verification_token_*` columns via the CRM kernel's
  `issueChannelVerificationToken` / `consumeChannelVerificationToken`; redeemed at the
  session-less `GET /api/inbox/verify/:token`, which scans org scopes like the API-key
  routing) · a confirmed close returns the pane to the folder · wide HTML mail scrolls
  inside its bubble · the AI layer retries transient (502) round trips with backoff and
  treats a 200 carrying an error body, and a `refusal` finish, as failures.

## Deferred (planned, not built)

- **Smaller deferred items rolled out of earlier phases:** per-user notification
  preferences (a core-level prefs change, Phase 7) · double-opt-in *consent* verification
  (the address-confirmation link proves ownership only; marketing consent still stands
  on the checkbox alone, Phase 9) · `bounce_count` history column + contact-record "Not receiving" badge
  (Phase 8, both need CRM-side changes) · staff reply-by-email signed addresses · i18n +
  localized courtesy mail (Phase 11, deferred to core-first i18n).
