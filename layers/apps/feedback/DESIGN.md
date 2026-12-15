# Feedback: design system

How the Feedback app looks and behaves as built, so another client (a mobile app, a native shell) can reproduce it. Who uses it and why is in [PRODUCT.md](PRODUCT.md). The host-wide rules it follows are in [core's DESIGN.md](../../core/DESIGN.md); this file records only what Feedback adds or relies on.

Built on Nuxt UI v4. The layer sets no theme tokens of its own: every colour below is a host token, a Nuxt UI semantic colour name, or one of the raw tints listed under "Raw colours".

## Tokens

### Host theme (core `main.css` + `app.config.ts`)

- Font: **Public Sans**, sans-serif fallback. One family for everything.
- `primary` = green, `neutral` = slate in light mode; in dark mode the neutral scale is swapped for a chroma-free charcoal (Nuxt UI's "old neutral").
- Other semantic colours are Nuxt UI defaults: `info` blue, `warning` yellow, `error` red, `success` green.

Green scale (primary): 50 `#EFFDF5` · 100 `#D9FBE8` · 200 `#B3F5D1` · 300 `#75EDAE` · 400 `#00DC82` · 500 `#00C16A` · 600 `#00A155` · 700 `#007F45` · 800 `#016538` · 900 `#0A5331` · 950 `#052E16`.

Neutral steps (light = slate, dark = charcoal):

| Step | Light (slate) | Dark (charcoal) |
|---|---|---|
| 50 | oklch(98.4% 0.003 247.9) | oklch(98.5% 0 0) |
| 100 | oklch(96.8% 0.007 247.9) | oklch(97% 0 0) |
| 200 | oklch(92.9% 0.013 255.5) | oklch(92.2% 0 0) |
| 300 | oklch(86.9% 0.022 252.9) | oklch(87% 0 0) |
| 400 | oklch(70.4% 0.04 256.8) | oklch(70.8% 0 0) |
| 500 | oklch(55.4% 0.046 257.4) | oklch(55.6% 0 0) |
| 600 | oklch(44.6% 0.043 257.3) | oklch(43.9% 0 0) |
| 700 | oklch(37.2% 0.044 257.3) | oklch(37.1% 0 0) |
| 800 | oklch(27.9% 0.041 260) | oklch(26.9% 0 0) |
| 900 | oklch(20.8% 0.042 265.8) | oklch(20.5% 0 0) |
| 950 | oklch(12.9% 0.042 264.7) | oklch(14.5% 0 0) |

Semantic tokens the app uses (`n-` = neutral step above):

| Token | Light | Dark | Used for |
|---|---|---|---|
| `--ui-primary` | green-500 `#00C16A` | green-400 `#00DC82` | unread dot, active tab underline, links, focus rings, Send; team message header at 10% (15% dark) |
| `--ui-text-highlighted` | n-950 | `#fff` | titles, names, the report's text |
| `--ui-text` | n-800 | n-100 | message bodies, hover text |
| `--ui-text-toned` | n-700 | n-200 | phone-row status prefix |
| `--ui-text-muted` | n-600 | n-300 | column heads, previews, times, emails, field-change rows, composer hints |
| `--ui-text-dimmed` | n-500 | n-400 | device-detail labels, team icon, empty-state icons, footnotes |
| `--ui-bg` | `#fff` | n-900 | page, conversation cards, composer; the 4px ring that cuts the line around avatars and dots |
| `--ui-bg-elevated` | n-100 | n-800 | row hover/focus (at 60%), tab counts, team chat bubble |
| `--ui-bg-accented` | n-200 | n-700 | selected / hovered sidebar project |
| `--ui-border` | n-200 | n-800 | row rules, panels, tab bar, the conversation line, team message cards |
| `--ui-border-accented` | n-300 | n-700 | field-change dots; card outline in dark |
| `--chrome-bg` | `--ui-bg-elevated` | mix(n-800, n-900) | sidebar, public page header |

Cards are plain `UCard` (core default variant `subtle`, `dark:ring-accented`).

### Raw colours

Two Tailwind tints mark who a conversation card belongs to. Violet is Feedback's (the person who sent it); amber is the records layer's (internal notes, used here through `registerRecordsInternalComments`).

| Element | Light | Dark |
|---|---|---|
| Person's card border (report, their messages) | violet-300 | violet-800 |
| Person's card header fill / rule | violet-50 / violet-200 | violet-950 at 40% / violet-900 |
| Note card border | amber-300 | amber-700 |
| Note card header fill / rule | amber-50 / amber-200 | amber-950 at 40% / amber-800 |
| "Internal note" label + lock, "Add note" text | amber-800 | amber-300 |
| Composer box in Note mode: border / fill | amber-300 / amber-50 at 60% | amber-700 / amber-950 at 30% |
| Note editor ring (`tone="warning"`): rest / focus 2px | amber-300 / amber-500 | amber-700 / amber-500 |

Team messages use no raw colour: `--ui-border` outline, `--ui-primary` header tint. So the three voices are violet (them), green (the team, to them), amber (the team, to itself).

Everything else coloured is a Nuxt UI `UBadge` / `UButton` colour name. `soft` = colour at ~10% fill with colour text; `outline` = colour ring with colour text, no fill.

### Radius

Nuxt UI `--ui-radius` 0.25rem; controls and badges `rounded-md` (6px); panels, composer, conversation cards and chat bubbles `rounded-lg` (8px); unread dot, tab counts and avatars round.

## Type ramp (as used)

| Element | Size | Weight | Colour |
|---|---|---|---|
| Project title (page h1), sidebar "Feedback" | 20px `text-xl` | 600 | highlighted |
| Item title on detail page | records header (larger, 600) | 600 | highlighted |
| Public page greeting h1 | 24px `text-2xl` | 600 | highlighted |
| Public card heading | 16px | 600 | highlighted |
| Report text (first card) | 15px, relaxed leading | 400 | highlighted |
| Inbox row title | 14px `text-sm` | 400; 600 when unread | highlighted |
| Inbox row preview | 13px | 400 | muted |
| Submitter name / email in row | 14px / 12px | 400 | highlighted / muted |
| Column heads | 12px `text-xs` | 500 | muted |
| Inbox tabs | 14px | 500 | highlighted active, muted idle |
| Tab count pill | 12px | 600 | muted on elevated |
| "Conversation" heading | 12px uppercase, wide tracking | 600 | muted |
| Card author | 14px | 500 | highlighted |
| Card meta (verb, via, time, labels) | 12px (report verb 14px) | 400 (note label 500) | muted (amber for the note label) |
| Card body | 14px | 400 | `--ui-text` |
| Field-change row | 13px | 400 | muted |
| Page link, device details | 13px | 400 | link primary; labels dimmed, values `--ui-text` |
| Composer hint | 12px | 400 | muted |
| Part labels ("Problem", "Your idea") | 12px | 500 | muted |
| Public chat bubble text | 16px | 400 | default |
| Footnotes / help lines | 12px | 400 | muted or dimmed |

## Layout and density

- **Shell.** Every team page is a full-height split: the Feedback sidebar (256px, `--chrome-bg`) docked at `lg` (≥1024px) and up; below that a menu button opens it as a left slide-over (max 320px). The working pane scrolls on its own.
- **Pane padding.** 16px sides on phones, 24px from `sm` (640px). Header row 16px from the top; list area 16px top and bottom.
- **Inbox table.** Rows 12px top/bottom, cells 12px left/right; header cells 8px top/bottom. 1px `--ui-border` rule under every row. The table sits edge to edge in a `UCard` with no body padding; "Show more" (ghost, small) is in the card footer.
- **Conversation.** A 2px `--ui-border` vertical line runs behind the entries through the avatar column (15px from the left). Each card entry: small avatar, 12px gap, then a bordered `rounded-lg` card; 8px above and below. Avatars carry a 4px `--ui-bg` ring so the line breaks around them. Card header 12px × 6px with a 1px rule under it; body 12px × 10px. Field-change rows: 6px above and below, a 12px hollow dot (2px `--ui-border-accented` ring on `--ui-bg`) sitting on the line, then the sentence.
- **Detail page.** At `lg`: main column plus a 384px field sidebar, 24px gap. Below `lg` one column: header, the conversation, the "Add" buttons, then the fields; the Created / Updated line is hidden there.
- **Public page.** No app chrome; a 56px `--chrome-bg` header (green message-heart icon, org or app name, theme toggle); content max 768px wide, 32px top padding, 32px above each section, 20px between cards.

## Components

### Sidebar project list

- Each project: inbox icon (20px), name (truncates), a users icon in dimmed text when the project is limited to teams (tooltip "Only <teams>"), then a count badge.
- **The count means "needs you":** the larger of items in New and items answered since you last looked. `primary` / `soft` / `sm`, capped at "99+", hidden at 0.
- Selected project: accented fill, highlighted text, 500 weight. Others: muted, accented fill on hover.
- Footer: "Feedback settings" (needs `feedback.write`). Header "+" makes a project; on the phone drawer it's a "New project" row in the footer instead.

### Project header

Title, then an **Inbox / Board** segmented switch (bordered group of two small buttons; active one `primary` `soft`, the other `neutral` `ghost`), an outline "Add" button (opens a modal: Title, Type as horizontal radios, defaults to Task), and a ghost settings icon.

### Inbox tabs and filters

- Tabs **Open / Pending / Closed** as underlined links: active has a 2px `--ui-primary` bottom border. Each carries its count in a pill.
- Right-aligned on the same rule: search (224px, "Search feedback or people…", 250ms debounce), Type select (112px), Assignee select (160px: "Assigned to me", "Unassigned", then people). A ghost "Clear" appears only while a filter is set.
- Empty texts: filters set: "Nothing matches these filters."; Pending: "Nothing is waiting on a reply."; Closed: "Nothing has been closed yet."; Open: "No open feedback. New feedback from the widget lands here."

### Inbox table

| Column | Content | Shown from |
|---|---|---|
| (dot) | 8px `--ui-primary` dot when unread | always |
| From | small avatar (28px) + name over email ("No email left"); "Team" for items the team filed | `sm` (640px) |
| Feedback | title, then the preview line | always (takes the free width) |
| Type | type badge | `md` (768px) |
| Status | status badge | `sm` |
| Messages | mail icon + count, only when > 0 | `lg` (1024px) |
| Last activity | relative time, right-aligned (closed time on the Closed tab) | always |

- **Preview line:** the latest message as "Author: body" (the team side falls back to "The team"). With no messages, what they sent minus the part the title already repeats.
- **Phone (< 640px):** column heads become screen-reader only. The preview line is prefixed with the status label (only when not New, toned, 500) and the sender's name: "Pending · Alice · Alice: Yes, same…". Dot and time align to the top.
- **Unread:** dot plus a 600-weight title. Nothing else changes.

### Badges

All badges are `UBadge` size `md` in the inbox, default size elsewhere.

**Type** (always `soft`):

| Type | Colour |
|---|---|
| Bug | `error` |
| Idea, Feature | `info` |
| Task, Artifact | `neutral` |

**Status, team side:** New and Pending are `soft` (need action); the rest are `outline`.

| Status | Colour | Variant |
|---|---|---|
| New | `primary` | soft |
| Pending | `warning` | soft |
| Discuss | `neutral` | outline |
| Todo | `info` | outline |
| Doing | `info` | outline |
| Done | `success` | outline |
| Archive | `neutral` | outline |

Priority (Low neutral, Medium info, High warning, Critical error) and Phase (Backlog neutral, Planning info, Building warning, Testing success) appear on records cards and fields, same colour names.

### Item detail page

The records detail page with Feedback plugged in (`timelineFirst`, `hideStatusBadge`), the same view a card opens in from the Board. Main column, top to bottom:

1. **Header:** back link naming the project, the title (editable), no status badge; actions, all small outline: **Copy for AI** (clipboard icon), **Move to** (swap icon, chevron) listing every other status, then Share and the delete icon from records.
2. **The team's text:** Description, Plan, Testing results and What was done as stacked rich-text editors once they have text; while empty, small outline "+ Description" / "+ Plan" / "+ Testing results" / "+ What was done" buttons in one row. What was done is the team's record of how the item was resolved; the person who sent it never sees it.
3. **Conversation** (below).
4. Created / Updated line in relative times (hidden below `lg`).

The field sidebar holds Status, Type, From (read-only), Project, then the rest as "+ Field" buttons while empty. "Team notes" holds Files. The person's own uploads are not the Files field: they are attachments under the key `feedback:submission` and show as thumbnails on the report card.

### Conversation

The records timeline registered as a conversation (`registerRecordsConversation`, heading "Conversation", `hideCreated`): **oldest first**, a ghost "Load older" (history icon) at the top, the composer at the end. The "created" row is left out because the report card shows how the item began. At an equal timestamp a field change sorts after the entry that caused it, so "Admin moved this to Pending" follows the message that did it.

| Entry | Look |
|---|---|
| Report (first card, only when someone sent it) | violet card. Header: "**Name** reported a problem · 9h ago" (verb by type: "reported a problem", "shared an idea", "sent feedback"); right side their email (or "No email left"), "· N open" when more than one, then, with the CRM on, their contact as a neutral xs link button (contact icon, truncated name) or, when no contact holds the address, a small outline **"Add to contacts"** button (user-plus icon) opening the **Add to contacts** modal (`ContactModal`: New contact / Existing contact as cards when both are allowed, then Name, or a contact search), ⋯ menu: Change name or email ("Add their email" when they left none; needs `feedback.write`), then Copy link to their page, Open their page, then Replace their link (confirms first). Body: their text at 15px, labelled "Problem" / "Suggested solution" (an idea: "Idea" / "Problem it solves") only when both exist; the page they were on as a green globe link (host + path); screenshots as 128×80 thumbnails opening a lightbox; then, under a rule, a ghost "Device details" toggle, closed by default, opening a label/value list in words (Browser, System, Device, App version, Window, Screen, Pixel ratio, Theme, Language, Time zone, Connection, then other plain values). Raw structures never show; the user agent is the Browser value's tooltip. |
| Message from the person | violet card; header name, reply icon + "replied by email" / "replied on their feedback page" / "wrote in the feedback widget", time at the right; plain-text body |
| Message to the person | `--ui-border` card, `--ui-primary` tinted header; send icon + "emailed <address>"; the body is the records rich text, read-only, with its pictures (plain text for older messages). The message that marked the item done adds a `--ui-success` 12px 500 "Marked done" label with a circle-check icon before "emailed <address>" |
| Internal note | amber card (records `CommentBubble` `card` + `internalLabel`); header author, amber lock + "Internal note", time, "(edited)", ⋯ Edit / Delete on your own; rich-text body |
| Field change | one muted line on a hollow dot: "**Actor** moved this to Pending · 1h ago" (records `ActivityEntry` `compact`) |

The person's avatar colour keys on their submitter id on every card (report and their messages), so it never changes within an item. The header tint, not position, says who is speaking; nothing internal can be mistaken for a message.

### Composer

- One box after the last entry, with a tab switch at its top-left as small buttons: **Reply** (reply icon, first) and **Internal note** (lock icon). Active Reply is `primary` `soft`, active Internal note `warning` `soft`, idle `neutral` `ghost`. The last tab used is remembered per record in `localStorage` (`records-composer-tab:<recordId>`), else Reply.
- Every tab stays mounted, so a draft survives switching.
- **Reply** (`MessageComposer`): the records rich-text editor as a comment box (toolbar, pictures pasted, dropped or picked), "Write to <first name>…", inside `p-2`; the box's border turns primary on focus. Under it: **"Wait for <Name>'s reply · moves to Pending"** (on by default) and **"Mark as done"** checkboxes, only one ticked at a time; muted truncating "Emails <address> · only the button sends"; a small `neutral` `outline` **"Save draft"** button (save icon) and a small primary **"Email <first name>"** button (send icon). Sending with Mark as done toasts "Marked as done." and throws confetti. No keyboard shortcut sends: an email can't be taken back.
- **A saved draft** (one per item, shared by the team) opens in the Reply box with its pictures and its checkbox choices, and brings the Reply tab forward. Above the editor, a 12px muted line: a sparkles icon (AI) or a pen icon (a person), "**Draft by Claude for <Name>**" / "**Draft by <Name>**" in toned 500, "· <RelativeTime> · not sent yet", and a ghost xs **"Discard"** (trash icon, confirms first) at the right. Sending it removes it.
- In the inbox table, an item with a saved draft starts its preview line with "**Draft**" in `--ui-warning` 500.
- When the person left no email, or the caller lacks `feedback.write`, the Reply tab holds a muted line saying why ("<Name> left no email address, so there's no way to write to them. Add an internal note instead." / "You can't write to the people who send feedback here.").
- Beside the no-email line, a small outline **"Add their email"** button (for `feedback.write`) opens the **Who sent this** modal (`SubmitterModal`): Name and Email fields, with "This changes them on the N other items they sent too." when the person has others. The same modal opens from the report card's ⋯ menu.
- **Internal note:** the whole box turns amber (see Raw colours); the records rich-text editor with an amber ring (`tone="warning"`), placeholder "Write an internal note… only your team sees it"; footer: a **"Mark as done"** checkbox (`warning`, off), the hint "⌘↵ adds it · only your team sees it" and a small `warning` `soft` **"Add note"** button with amber-800 / amber-300 text. Cmd/Ctrl+Enter adds the note.

### Submitter's public page

- Greeting "Hi <first name>, here's your feedback", under it "N open, M waiting for your reply. Finished items leave this page." (or the no-open-feedback line).
- **Order.** Items in Pending when the page opened sit first under "Waiting for your reply" (14px 600 muted heading), the rest under "Your other open feedback"; with nothing waiting there are no headings. Finished items whose last word from the team marked them done (closed in the last 30 days) come last under "Finished", with a neutral "Done" / "Closed" badge; with no open items the greeting's line is just "You have no open feedback." Placement is fixed for the page's life, so an item someone just answered doesn't jump sections; a reload re-sorts it.
- One `UCard` (`as="article"`, no body padding) per open item. Header: "<Problem|Idea|Request> · <project>" muted 14px, and a `neutral` soft status badge at the right (none for Pending: the section and a `--ui-warning` 60% ring say it). No title: the story opens with their own words.
- **The story.** An `<ol>` with a 1px `--ui-border` line through a 24px dot column, 12px gap to the text, 20px between steps.
  - First step, "**You sent this** · <RelativeTime>", on a solid `--ui-primary` dot with a send icon: their words at 16px highlighted (labelled "Your idea" / "The problem it solves", etc. only when there are two parts), their screenshots as 176×112 thumbnails (click opens a `UModal` up to 5xl with the full image, which links to the original), and the page link. Never the team's headline in their place; "No description." when they sent nothing.
  - Then each message in order: "**<Name> replied**" on an accented dot with a message icon, the words in a `rounded-lg` box on `--ui-bg` with a `--ui-border` ring (rich text rendered: headings, lists, links, pictures full width); "**<Name> told you what was done**" for the message that marked it done, the same box on a solid `--ui-success` dot with a check icon; "**You replied**" (after a team message) or "**You added**" on a plain dot with a corner-arrow icon, the words as plain text.
  - Last step, on a dashed dot: one `lg` button. "**Reply to <name>**" (primary, reply icon on the dot) when the team spoke last, else "**Add more details**" (neutral outline, plus icon on the dot). 44px tall on phones.
- **Writing.** The button opens a labelled 3-row textarea in place ("Your reply to <name>" / "More details"), focused, with Cancel (ghost) and Send (primary, send icon). One box open at a time; each item keeps its own draft. Cmd/Ctrl+Enter sends; Escape closes an empty box. After Cancel or Send focus returns to the item's button, and "Sent. The team has been told." shows under it for 5 seconds in a polite live region.
- Closing footnote, centred, 12px dimmed: the page is private and anyone with the link can reply as them.
- An invalid link shows a broken-link icon, the error as h1, and where to find a working link.

## Interaction rules

- **Whole row is the link.** The title is the only focusable element; its `::after` covers the row, so a click anywhere opens the item, Tab reaches each row and Enter opens it. Focus shows a 2px inset `--ui-primary` ring around the row plus the 60% elevated fill; hover shows the fill. The time stays above the overlay so its hover tooltip works.
- **Move to with Undo.** Picking a status saves at once and toasts "Moved to <Status>" (success) with an outline Undo action that restores the previous status without a second toast. Moving to Done also fires confetti. Toasts last 3s with a countdown ring on the close button.
- **Sending a message** toasts "Sent to <name>", plus "Moved to Pending until they reply." when waiting, then refreshes the conversation and sidebar counts.
- **Keyboard.** Cmd/Ctrl+Enter adds an internal note and sends the submitter's reply box on their page; the team's Reply sends only from its button. Send buttons are disabled while the text is empty.
- **Copy for AI** puts the item on the clipboard as Markdown (built by `GET /api/feedback/items/:id/ai-context`): title and fields, what they reported, the conversation with notes oldest first, Description / Plan / Testing results / What was done, signed file links, an action line chosen by status (Doing by its phase), and the machine data as JSON. The clipboard write starts inside the click (Safari). Toast "Copied for AI".
- **Live refresh.** The inbox and sidebar counts reload quietly every 30 seconds while the browser tab is visible, and again on returning to it. Quiet reloads never show a spinner or replace the list with an error.
- **Opening an item marks it read** and refreshes the sidebar counts.
- **URL state.** `?view=board` (Inbox is the default, no param), `?tab=pending|in_progress|closed` (Open default), `?q=`, `?type=`, `?assignee=me|none|<userId>`. Changes use `replace`, so Back leaves the project rather than stepping through filters; any URL reopens the same list. `/feedback` opens the project used last, else the first.
- **Empty as button.** Long-text fields marked `emptyAsButton` (Description, Plan, Testing results, What was done) take no space until someone adds one; they sit at the top of the main column, above the conversation.
- Board view is the views layer's built-in board for the project (status columns), embedded; Feedback adds no board UI of its own.

## Status vocabulary: team vs submitter

The team sees the record statuses; the submitter sees plain words, and closed items leave their page.

| Key | Team label | Submitter label | Submitter badge |
|---|---|---|---|
| new | New | Received | `neutral` soft |
| pending | Pending | Waiting for your reply | none (own section) |
| discuss | Discuss | Being discussed | `neutral` soft |
| todo | Todo | Planned | `neutral` soft |
| doing | Doing | In progress | `neutral` soft |
| done | Done | (leaves the page) | |
| archive | Archive | (leaves the page) | |

Type for the submitter: Bug → "Problem"; Idea, Feature → "Idea"; Task, Artifact → "Request".

Team inbox tabs group statuses: **Open** = everything not closed, **Pending** = pending only, **Closed** = Done and Archive.
