# Views: design

How the Views landing page looks and behaves, for anyone building it again in another client (a mobile app) or changing it here. Product facts are in [PRODUCT.md](PRODUCT.md); rules every page follows are in core's [DESIGN.md](../../core/DESIGN.md).

## Tokens

Views uses the host's theme and sets no tokens of its own. What the page reads:

| Use | Token | Light | Dark |
|---|---|---|---|
| Page and card fill | `--ui-bg` | `#fff` | `#171717` |
| Row hover, header row of the table | `--ui-bg-elevated` at 50% / 40% | slate-100 | neutral-800 |
| Lines | `--ui-border` | slate-200 | neutral-800 |
| Names, headings | `--ui-text-highlighted` | slate-950 | `#fff` |
| Secondary text, icons | `--ui-text-muted` | slate-600 | neutral-300 |
| Column headers, unstarred star, empty status | `--ui-text-dimmed` | slate-500 | neutral-400 |
| Pin marker, focus ring, primary button | `--ui-primary` | green-500 | green-400 |
| Star when on | Nuxt UI `warning` | amber | amber |
| Overdue date | `--ui-error` | red | red |
| Status segments | `--ui-<color>` of the status option's color (`primary`, `secondary`, `success`, `info`, `warning`, `error`); any other color draws `--ui-text-dimmed` | | |

Type is the host's (Public Sans): page title 18px/600, card titles 16px/600, row names 14px/500, meta lines and legends 12px/400 with counts at 600.

## Layout

- Content is capped at `max-w-7xl` and centred.
- Order: title row (title, "Find a view", "New view"), pinned panels, then the "All views" table beside a 18rem "Starred" card. Below `lg` the Starred card moves above the table; below `md` the panels stack in one column.
- Pinned panels sit in a grid: 1 column, 2 from `md`, 3 from `xl`.

## Components

- **Pinned panel** (`PinnedPanel.vue`), a `UCard`:
  - header: view icon, name (a link), "type · layout · N tabs", a primary pin marker ("Pinned for everyone"), ⋯ menu
  - a status bar 8px high, one segment per status with records, closed statuses at 50%, then a legend of dot, label and count (legend reserves two lines from `sm` so neighbours line up)
  - up to three open records, soonest due first: name, due label ("Today", "Tomorrow", "In N days", a short date after two weeks, "N days late" in error colour), up to two assignee avatars; each opens the view with the card open
  - footer link "Open board / list / table / calendar" with the record count
  - on a phone the records list is hidden
- **Table row** (`ViewTableRow.vue`): icon, name (the whole row is the link), pin marker if pinned, type, layout (with tab count), owner (or a "Built-in" badge), who sees it (Everyone, team avatars and names, Private, Shared with me), star, ⋯. Below `md` only icon, name with "type · layout", star and ⋯ show.
- **Audience chips**: All, Everyone, Teams, Private, Shared with me, each with its count; chips with nothing in them are hidden unless selected. The chosen chip is solid neutral; the rest outlined.
- **Starred card**: starred views (icon, name, "type · layout", amber star that unstars), then "Cards and boards" with the favorite rows.

## Interaction

- Lists sort by name; a column header click sorts by it, again to reverse.
- "Find a view" filters the table and the Starred card by name, type and owner; `/` focuses it.
- Starring is instant. Unstarring shows a toast with Undo.
- Pinning and unpinning (people with `views.pin`, views open to Everyone) are instant and always toast with Undo; undoing an unpin puts the view back in its place.
- People with `views.pin` reorder panels by dragging a panel or with "Move earlier / later" in its ⋯ menu. Others can't drag.
- With no pins, people with `views.pin` see a one-line hint where the panels would be; others see nothing.
- While the list loads: a skeleton panel per pinned view and skeleton rows, so the table doesn't jump. A failed load shows a soft error with Retry; a failed panel shows "Couldn't load this view's records" with Retry.
- A view's header carries the same star, and the pin for people with `views.pin`.
