# Nuxtinator UI rules

For anyone building pages in a nuxtinator host or layer. Read this before any UI work and follow it. In a consumer project it sits at `_layers/core/DESIGN.md`.

These rules hold on any page. How one feature works (a record's details, a view's board) and the components it's built from are in `documentation/ux-feature-decisions.md` in the nuxtinator repo, not here.

The reasoning behind each rule, and what was tried and rejected, is in the nuxtinator repo: `documentation/ui-style-decisions.md`, or `documentation/ux-feature-decisions.md` for a rule that came out of one feature. Change a rule there and here together.

## Use the core components

Reach for these before writing your own markup. They hold the styling, so a fix in core reaches every page.

| Need | Use |
|---|---|
| Help or explanation for a field or section | `<InfoTip text="…" />` |
| When something happened (a message, a note, an activity row) | `<RelativeTime :value>`: "3h ago", the full date and time on hover, and a tap switches every time on the page to exact times. Inside a clickable row add `hover-only` |
| Sidebar | `<SidebarPanel>` with `<SidebarNav :items>` inside |
| Settings page | `<SettingsGroup title>` cards of `<SettingsRow label value>` rows; `useSettingsRow(id)` keeps one row open at a time |
| Page or tab edited as one form | `<SaveBar :dirty :saving @save @discard>` at the end of the form, with `useUnsavedGuard(dirty, discard)` |
| Confirm before a destructive action | `if (!await confirmAction({ title, confirmLabel })) return` with `const confirmAction = useConfirm()`; or `<ConfirmModal v-model:open @confirm :loading>` when the modal should stay open while the work runs |
| Labelled divider | `<USeparator label="…">` |
| Theme or language picker | `<ThemeToggle>`, `<LocaleSwitcher>` |
| Who can see a project, portfolio or other container | `<TeamAccessField app-id v-model:visibility v-model:team-ids>` in its create and settings forms; add `levels` with `v-model:org-level` / `v-model:team-levels` when Everyone and teams also get Can view / Can edit (a newly ticked one starts at Can edit) |
| Admin "show all teams" switch | `<ShowAllTeamsToggle app-id>` in the app's sidebar or toolbar, behind `<app>.all_teams` |
| Manage one scope's groups / limit an app to groups | `<GroupsManager>` / `<AppGroupsModal>` |
| Show a group in a list or picker | `<GroupAvatar :name :icon :image>` beside its name; in a menu or select item, `avatar: groupAvatarProps(group)` |
| Pick an icon | `<IconPicker v-model>`: a square button showing the icon. Beside a name field it goes before the input. When the thing already has an avatar, make the avatar the button and put `<IconPickerPanel>` in its popover |
| Show a person's avatar | `<UAvatar v-bind="userAvatarProps({ id, name, email, image })">`: their image, else two initials on their own color; in a menu or select item, `avatar: userAvatarProps(user)` |
| Set a person's avatar | `<UserAvatarPicker :user-id :endpoint :avatar :name @update>`: the avatar is the button; its popover uploads or removes the image at once |
| Upload or remove an image from a popover | `<ImagePickerPanel :info :has-image @choose @remove>`: a drop zone that also opens the file browser, and Remove |

## Keep pages uncluttered

- **Explanations go behind an (i) icon, not on the page.** Put `<InfoTip>` next to the label or heading. On a `UFormField`, use the label slot: `<template #label>Label <InfoTip text="…" /></template>`. For longer help, put `<p>` paragraphs inside `<InfoTip>`.
- No full-sentence `description` under each field, and no intro paragraph under page or section headings.
- Show on the page only what the user needs right now: short labels, validation errors, and a short note on why a control is disabled (`help="Set by the platform operator."`).
- No subtitle that repeats the page title.

## Page titles

- **Every page sets its own document title** with `useHead({ title })`: the most specific thing on screen (the record, view, conversation or file name, with a generic noun while it loads), else the page heading. It's what the browser's tabs and back-button history show.
- **Set only the page's part.** Shells add the rest with `useTitleSuffix()`: the active app in the default layout, `Admin` in the admin layout, `Settings` in the org settings shell, then the site name at the end (`Liam O'Connor · CRM · Go Apps`). A shell page with its own children (like the org settings shell) calls `useTitleSuffix('…')` itself.

## Containers and rows

- **Content sits in cards, not loose on the page background.** Each list, form section or group of controls is a `UCard`: its title (with any badge or actions) in `#header`, its rows or fields in the body, its main action ("Add …") in `#footer` when it has one. The page background holds only the page title and the cards.
- **A row shows its value first and at most one action button**, usually Change. Its other actions go in a ⋯ menu (`UDropdownMenu`), destructive ones last in their own group with `color: 'error'`. Don't put a card-header ⋯ menu directly above a row's ⋯ menu.
- **Finished items sort last.** Ended, archived or closed items go below the active ones, with a neutral badge and a muted title.

## Settings pages

Use one of two patterns per page or tab.

**Rows**, for settings that each stand on their own:

- Group settings as rows in a few `SettingsGroup` cards, not one card per setting. Each row shows label, current value and an action.
- Forms stay closed until the user acts: a row's Change button opens its form under the row (the `panel` slot with `open`), with Save and Cancel. One row open at a time.

**One form with a save bar**, for settings edited together (a whole tab, or anything with a live preview):

- The fields are open on the page, grouped in a few cards, with no per-section Save buttons.
- End the form with `<SaveBar>`. Save stays disabled until something changes; Discard changes appears beside it once it has.
- Call `useUnsavedGuard(dirty, discard)` so switching tabs, leaving the page or closing the browser tab asks before dropping unsaved edits. Tabs on the page need `activation-mode="manual"`.
- A toggle that takes effect on its own (a switch) may still save at once; keep it out of `dirty`.

Either way, destructive actions open behind an outlined error button and confirm with `ConfirmModal`.

## Dialogs and feedback

- Creating something starts from an "Add …" button that opens a modal with its fields. No input field sitting next to the create button on the page.
- A list page of things meant for different people (Everyone, a team, only me) is a list per audience, side by side, rows showing icon and name only, sorted by name. A shared list may instead follow an order that people allowed to arrange it for everyone set, with what nobody placed following by name. Each list's header has a ghost "+" that opens the create modal already set to that audience; a narrower audience's list (a team, shared with me) sits under its wider one and shows only when it has something.
- Items declared in code that nobody can change (a built-in view) sit in the list they belong to and carry a "Built-in" badge in their row and their header. They show no rename, sharing or settings controls; a "Copy" action makes an editable one.
- People on a card or list row are avatars only, never names (`userAvatarProps`), with the name as the tooltip.
- To show another app's content inside your page (a meeting's tasks), embed that app's own panel without its back button and title, with an "Open in <App>" link. Don't build a second UI for the same data.
- A modal with a form uses `UModal`'s `title`, `#body` and `#footer`: the title in the header, fields in the body with `space-y-5`, Cancel and the main action at the end of the footer (the submit button points at the form with `form="<id>"`).
- A create modal whose right settings depend on what the thing is for opens on a grid of "What are you …?" tiles that preset them; the name follows, and the detailed choices sit under "More options".
- A choice among two or three kinds (a layout, how a board gets its columns) is a row of cards, each with an icon and a name: `URadioGroup` with `variant="card"` and `indicator="hidden"`. Plain radio buttons are for choices that need no picture.
- Reordering is drag and drop only. No up/down arrow buttons and no "Move up" / "Move down" menu items, anywhere.
- Never use `alert()`, `confirm()` or `prompt()`. Confirm with `useConfirm()` / `ConfirmModal`; report success and errors with `useToast()`.

## Admin lists with details

- A list of things each with a details panel (mail accounts, domains) is a `UTable` inside a `UCard`, with the card's footer holding "Add …". Clicking a row opens its details in a `USlideover`; other per-row actions sit in a ⋯ menu.
- A details panel with several parts is one scrolling panel split into ruled sections (heading, then its content), not tabs.
- A small edit inside a details panel is a link button ("Change", "Replace") that opens its form under the row. A secret is never shown again: its masked value with "Replace".
- A column that would say the same thing on every row is left out; mark the one row that differs with a badge instead.
- Setting something up at an outside service (a mail provider) is a checklist of steps a person can do there: where to click, values to copy, and each step's state from the last check (green tick when done, amber with what's missing). Doing it automatically is an extra button, shown only when the key is known to allow it, and it confirms first.

## Colors and surfaces

- Use theme tokens, never raw grays: `text-(--ui-text-muted)`, `text-(--ui-text-dimmed)`, `border-(--ui-border)`, `bg-(--ui-bg-elevated)`. Raw `neutral-*` / `slate-*` classes break in one of the two modes.
- Headers and sidebars use `bg-(--chrome-bg)` (`SidebarPanel` already does).
- A link meant to take a person home uses `useHomePath()`, the target of the top bar's app name and the rail's top link, so every home link leads to the same place.
- Cards: plain `<UCard>` — core sets its fill and outline; don't restyle it. A hand-built card-like tile uses `bg-(--ui-bg-elevated)/50 hover:bg-(--ui-bg-elevated) dark:border-(--ui-border-accented)`.
- A board's columns sit edge to edge on `bg-(--ui-bg)`, each with its own `border border-(--ui-border)`, so neighbours meet in a 2px line; its cards are `bg-(--ui-bg-elevated)`, lighter than the column. On a card, a filled field has a `text-(--ui-text-toned)` icon and a `text-(--ui-text-highlighted)` value; an empty field's icon and "Add …" prompt are both `text-(--ui-text-dimmed)`, with a `border-dotted border-(--ui-border-accented)` outline around the prompt only, so empty fields read as placeholders. An empty people field keeps its icon and shows a dotted avatar-sized circle with an "A" in place of the prompt.
- A layer never overrides theme tokens. A host may, with plain `:root { … }` / `.dark { … }` rules in its own CSS.
- A host that overrides `--ui-primary` overrides `--ui-text-inverted` with it, in both `:root` and `.dark`, and checks 4.5:1 between them. A brand color lightened for dark mode needs dark text.

## Nuxt UI gotchas

- Never put an option with `value: ''` in a `USelect` / `USelectMenu` `:items`: it throws and the menu opens empty. Express "nothing selected" with the `placeholder` prop.
