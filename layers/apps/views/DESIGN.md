# Views: design

How the Views landing page looks and behaves, for anyone building it again in another client (a mobile app) or changing it here. Product facts are in [PRODUCT.md](PRODUCT.md); rules every page follows are in core's [DESIGN.md](../../core/DESIGN.md).

## Tokens

Views uses the host's theme and sets no tokens of its own. What the page reads:

| Use | Token | Light | Dark |
|---|---|---|---|
| Page and card fill | `--ui-bg` | `#fff` | `#171717` |
| Row hover | `--ui-bg-elevated` at 50% | slate-100 | neutral-800 |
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
- Order: title row (title, "Find a view", "New view"), pinned panels, then three equal columns: Starred, Everyone (Teams under it), Private (Shared with me under it). Without anything starred, Everyone and Private share the width. Two columns from `md`, three from `xl`; below `md` everything stacks in that order, and the panels stack in one column.
- Pinned panels sit in a grid: 1 column, 2 from `md`, 3 from `xl`.

## Components

- **Pinned panel** (`PinnedPanel.vue`), a `UCard`:
  - header: view icon, name (a link), "type · layout · N tabs", a primary pin marker ("Pinned for everyone"), ⋯ menu
  - a status bar 8px high, one segment per status with records, closed statuses at 50%, then a legend of dot, label and count (legend reserves two lines from `sm` so neighbours line up)
  - up to three open records, soonest due first: name, due label ("Today", "Tomorrow", "In N days", a short date after two weeks, "N days late" in error colour), up to two assignee avatars; each opens the view with the card open
  - footer link "Open board / list / table / calendar" with the record count
  - on a phone the records list is hidden
- **List row** (`ViewListRow.vue`), 44px: icon, name (the whole row is the link), pin marker if pinned, "Built-in" badge on built-ins, then the star and ⋯. From `md` the star (until starred) and ⋯ show on hover or focus; on a phone they always show.
- **Group card** (`ViewGroup.vue`): icon, name and count in the header (views in folders included), a ghost "New folder" button on Everyone for people with `views.pin`, a ghost "+" for groups people create in (Everyone, Teams, Private), then its rows; an empty Everyone or Private says so. Everyone and Teams hold folders and views in one order; people with `views.pin` drag a row (folder or view) to another place in its list, and the drop target gets a primary inset ring while the dragged row fades to 50%.
- **Folder row** (`ViewFolder.vue`), 44px like a list row: a folder icon (open when expanded), the name, the count of the list's views in it in `--ui-text-dimmed`, and a chevron that turns down when expanded; the whole row toggles it. People with `views.pin` get a ⋯ menu (Rename, Move up, Move down, Delete folder). Expanded, its views follow as list rows indented under the name, which people with `views.pin` drag into any order within the folder. An empty folder (shown only to people with `views.pin`, under Everyone) says so when expanded.
- **Folder modal** (`FolderModal.vue`): a name field, for a new folder or a rename.
- **Starred card**: starred views (icon, name, "type · layout", amber star that unstars), then "Cards and boards" with the favorite rows.

## Interaction

- Everyone and Teams show their folders and views in the order people with `views.pin` arranged, by dragging or with Move up / Move down in a row's ⋯ menu; each folder's views likewise. What nobody placed (a new view, a view just moved to another list) follows the placed rows, by name; before anyone arranges a list, folders come first and views follow by name. Private and Shared with me sort by name.
- While "Find a view" has text, nothing can be dragged or moved: a filtered list would drop the hidden rows' places.
- Folders start collapsed. Expanding or collapsing one is kept for that person.
- A view open to Everyone or a team goes in a folder from its ⋯ menu ("Move to folder", with "New folder…" and "Take out of folder"), or from the Folder field in the create modal; both for people with `views.pin`. Moving a view toasts with Undo. Deleting a folder asks first and puts its views back in the list.
- "Find a view" filters every list by name, type, owner and folder name, and hides lists with no match; folders with a match show open, holding only the matches. `/` focuses it.
- Starring is instant. Unstarring shows a toast with Undo.
- Pinning and unpinning (people with `views.pin`, views open to Everyone) are instant and always toast with Undo; undoing an unpin puts the view back in its place.
- People with `views.pin` reorder panels by dragging a panel or with "Move earlier / later" in its ⋯ menu. Others can't drag.
- With no pins, people with `views.pin` see a one-line hint where the panels would be; others see nothing.
- While the list loads: a skeleton panel per pinned view and skeleton rows, so the lists don't jump. A failed load shows a soft error with Retry; a failed panel shows "Couldn't load this view's records" with Retry.
- A view's header carries the same star, and the pin for people with `views.pin`.
