# Views: product

## Who uses it

Members of an org, mostly at a desk on a wide screen, who open the same few shared boards and lists many times a day. Phone use is occasional: checking a board on the move, not building one.

## What the landing page is for

Getting to a view. People come to open one they already know, so the page leads with the views the org relies on and the ones each person keeps close, and keeps every list in a stable order.

## What it holds

- **Pinned for everyone.** Views pinned for the whole org, in the order they were arranged, each showing how its records stand (counts per status, what's due next) so people can check it without opening it. Only a view open to Everyone can be pinned. A pinned view someone narrows to a team or makes private drops out for the people who can no longer open it.
- **Starred.** Views each person stars for themselves, then the cards and card boards they marked as favorites. Left out for someone with neither.
- **Everyone, then Private.** Every other view a person can open, in lists by who it's for: open to everyone (with the person's teams' views under it), and private (with views shared with them under it). Names only, narrowed by typing a name. Everyone and Teams are in the order the org arranged (views nobody placed follow by name); Private and Shared with me are sorted by name.
- **Folders.** Views that belong together and are opened now and then (a developer's tech inventory) sit in a folder in the Everyone and Teams lists, collapsed to one line with a count, wherever in the list the org put it. Folders are the same for the whole org; each person sees one only when it holds a view they can open, and keeps their own choice of which are expanded. A view sits in at most one folder, and a pinned or starred view in a folder still shows as pinned or starred.

## Constraints

- Pinning for the org needs the `views.pin` permission, which org admins hold by default. Editing a view doesn't grant it, since a pin changes every member's page.
- Creating, renaming and deleting folders, putting a view in one, and arranging the order of the Everyone and Teams lists and of each folder's views need `views.pin` too, for the same reason. Only views open to Everyone or a team go in a folder. Deleting a folder deletes no view.
- Pins and stars take effect at once, with a toast that can undo them.
- The page uses the host's theme. Views never overrides theme tokens.
- Views for teams stay in the one list, without a heading per team.

## Principles

- A view stays where people left it: lists don't reorder when someone edits a view.
- What the whole org should see first is decided once, by someone allowed to, not by each person.
- Nothing personal (stars, favorites) is shown to anyone else.
