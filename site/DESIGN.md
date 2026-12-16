---
name: Nuxtinator landing page
description: Exploded Stack, an isometric assembly drawing of a Nuxt app and its layers
colors:
  bg: "#eef1f4"
  surface: "#ffffff"
  ink: "#0f172a"
  muted: "#4f5a6e"
  line: "#c9d1dc"
  tile: "#f1f5f9"
  host: "#f8fafc"
  foundation-green: "#15803d"
  platform-green: "#22c55e"
  apps-green: "#86efac"
  green-text: "#166534"
  lit-ink: "#052e16"
typography:
  display: { fontFamily: "Space Grotesk, system-ui, sans-serif", fontSize: "clamp(48px, 6.2vw, 88px)", fontWeight: 700, lineHeight: 0.94, letterSpacing: "-0.035em" }
  headline: { fontFamily: "Space Grotesk, system-ui, sans-serif", fontSize: "44px", fontWeight: 700, lineHeight: 1.05, letterSpacing: "-0.025em" }
  title: { fontFamily: "Space Grotesk, system-ui, sans-serif", fontSize: "27px", fontWeight: 700, lineHeight: 1.15 }
  body: { fontFamily: "Manrope, system-ui, sans-serif", fontSize: "16px", fontWeight: 400, lineHeight: 1.55 }
  label: { fontFamily: "JetBrains Mono, ui-monospace, monospace", fontSize: "12px", fontWeight: 700, lineHeight: 1.4, letterSpacing: "0.12em" }
rounded: { xs: "4px", sm: "6px", logo: "8px", tile: "10px", callout: "12px", card: "16px", slab: "18px" }
spacing: { pad: "56px", pad-tablet: "28px", pad-phone: "20px" }
components:
  button-primary: { backgroundColor: "{colors.ink}", textColor: "{colors.surface}", rounded: "{rounded.tile}", padding: "12px 18px", height: "44px" }
  button-primary-done: { backgroundColor: "{colors.foundation-green}", textColor: "{colors.surface}" }
  prompt-card: { backgroundColor: "{colors.surface}", rounded: "{rounded.card}", padding: "18px 20px 20px" }
  tile: { backgroundColor: "{colors.tile}", rounded: "{rounded.tile}", height: "64px" }
  tile-lit: { backgroundColor: "{colors.apps-green}", textColor: "{colors.lit-ink}" }
---

# Design System: Nuxtinator landing page

"Exploded Stack": the page is an exploded isometric assembly drawing.
Your app is the top slab, and each layer is a tile on the slab of its group. Audience and purpose: [PRODUCT.md](PRODUCT.md).

## Direction contract

- **THESIS.** The stack is the explanation: a project is a host lifted off three slabs of layers. It refuses the category default of a centred headline over a row of feature cards.
- **OWN-WORLD.** Cool slate paper, ink type, three greens from the logo that mean three groups. Slabs, tiles, dashed guides, leader lines with dot terminals, mono labels: drafting-sheet parts, no decoration.
- **STORY.** The visitor understands the app sits on layers, believes Foundation is always there and the rest is a choice, and copies the starter prompt.
- **FIRST VIEWPORT.** At 1440x900: top bar; headline left, prompt card right on the same baseline; below, the dashed "your app" slab and the Apps slab with tiles, labels to the right on leaders, the callout hint at left, the Platform slab's corner at the fold.
- **FORM.** Exploded assembly drawing. `seed:f1cb6ce274f71a4d`
- **FINISH.** unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance

## Tokens

All custom properties live on `:root` in [styles.css](styles.css); dark values come from `prefers-color-scheme: dark`. A dash means the light value holds in dark.

| Token | Light | Dark | Role |
|---|---|---|---|
| `--bg` | #eef1f4 | #0b1120 | Page background |
| `--surface` | #ffffff | #111a2b | Prompt cards, callout, targeted catalogue item, skip link |
| `--ink` | #0f172a | #e6e9ef | Body and heading text; step rules |
| `--muted` | #4f5a6e | #9aa5b8 | Secondary text, nav, leader lines and dots, host slab border |
| `--line` | #c9d1dc | #263247 | Hairline rings, dividers, dashed assembly guides |
| `--slab` | #ffffff | #162033 | Group slab face |
| `--edge` | #c9d1dc | #2a3750 | Slab and tile outline ring |
| `--tile` | #f1f5f9 | #1e293b | Tile face at rest |
| `--host` | #f8fafc | #0f172a | "your app" slab face |
| `--f` | #15803d | #16a34a | Foundation green; focus ring, accent word, lit outlines, "Copied" button |
| `--p` | #22c55e | #4ade80 | Platform green |
| `--a` | #86efac | #bbf7d0 | Apps green |
| `--green-text` | #166534 | #4ade80 | Green text: mono labels, tags, "Brings" lines |
| `--lit` | #86efac | - | Lit state fill (tile, layer name) |
| `--lit-ink` | #052e16 | - | Text and icon on `--lit` |
| `--act` | #0f172a | #86efac | Primary button fill |
| `--act-ink` | #ffffff | #052e16 | Primary button text |
| `--done-ink` | #ffffff | #052e16 | Button text in the "Copied" state |
| `--shadow` | #0f172a22 | #00000066 | Soft drop shadows |
| `--display` | Space Grotesk | - | Display family |
| `--body` | Manrope | - | Body family |
| `--mono` | JetBrains Mono | - | Code and label family |
| `--pad` | 56px | - | Page side padding (28px at 960, 20px at 760) |

**The Three Greens Rule.** Dark green `--f` is Foundation (always on), mid green `--p` is Platform, light green `--a` is Apps. Each group sets `--c` to its green, and `--c` paints only the slab's thick edge and the catalogue column's top rule. Never use a group green for anything else; `--f` doubles as the system accent (focus, lit outline, done state) because Foundation is always present.

**The Lit Rule.** `--lit` on `--lit-ink` means "this layer, now": a hovered, focused or highlighted tile or layer name. It never fills a resting element.

## Type ramp

Loaded from Google Fonts: Space Grotesk 700, Manrope 400 to 700, JetBrains Mono 400, 500 and 700.

- **Space Grotesk 700** (headings and names only)
  - 88px max, `clamp(48px, 6.2vw, 88px)`, line-height .94, -.035em: the hero h1, two lines, accent words in `--f`.
  - 44px / 1.05, -.025em (34px at 760): section headings.
  - 40px, -.02em: "your app" on the host slab, in `--muted`.
  - 27px / 1.15 (23px at 760): stack level headings.
  - 24px: step names. 19px: brand (16px in the footer). 17px: catalogue and callout layer names.
- **Manrope** (all running text)
  - 400, 16px / 1.55: body. 18px: hero lede (max 560px). 17px: section lede.
  - 400, 15px: level descriptions, catalogue pitches, footer. 14px: callout.
  - 600, 15px: nav (14px at 760) and the ghost link. 700, 15px: buttons.
- **JetBrains Mono** (code, names, metadata)
  - 700, 12px / 1.4, .12em, uppercase, `--green-text`: `.k` caption over a prompt.
  - 700, 13px, .12em, uppercase: catalogue column titles.
  - 400, 13.5px / 1.6: prompt text. 13px / 1.8: layer names in a level label.
  - 500, 12px / 1.3, .06em, `--green-text`: level tags ("apps · optional · 10").
  - 400, 12.5px: versions (`--muted`) and "Brings" lines (`--green-text`). 700, 15px: step numbers "01".

Headings use `text-wrap: balance`; paragraphs and list items use `pretty`.

## Components

**Top bar.** Max 1440px, 18px vertical padding. Logo 30px (8px radius, 1px `--line` ring) plus name; nav pushed right, 26px gaps, `--muted` turning `--ink` on hover. At 760 the Layers and Docs links hide.

**Hero.** Two columns, text and a 470px prompt card, bottom-aligned, 48px gap; one column at 960. The prompt card is the only element with both a ring and a drop shadow (`0 0 0 1px --line, 0 18px 40px --shadow`). It holds a `.k` caption, the prompt, the primary button and a ghost link.

**The stack.**
- Four `.level` rows, each a grid of slot and 400px label column (340px at 1260), 230px high, stacked by `z-index: 10 - --i`. Order top-down: host, Apps, Platform, Foundation.
- **Slab.** 520 x 260px, 22px padding, 18px radius, `transform: rotateX(60deg) rotateZ(-45deg)`. Shadow: `0 0 0 1.5px --edge`, then `10px 12px 0 -2px --c` (the slab's thickness), then `0 30px 60px --shadow`. The host slab has no thickness: `--host` face, 2px dashed `--muted` border, "your app" centred.
- **Tiles.** Five-column grid, 10px gap, 64px high, 10px radius, `--tile` with a 1px `--edge` ring, a 26px Lucide icon. Each tile is a link to its catalogue entry with `aria-label` and `aria-describedby` on the pitch.
- **Labels.** h2, then the level tag as its own `p.tag` line under it; Apps and Platform list every layer name, linked, separated by " · ". A leader line (80px, 1.5px `--muted`) ends in a 7px `--muted` dot at the slab edge.
- **Assembly guides.** Two 1px dashed `--line` verticals per slot (24px and 576px from the right). They start at mid-height on the host and stop at mid-height on Foundation, so the guides span exactly the assembly.
- **Callout.** 270px, absolute at the left page edge. At rest it is bare `--muted` hint text. When on: `--surface`, 12px radius, `--f` 1.5px ring and a soft shadow, holding name, version, pitch and "Brings …". It is `aria-hidden`; the tile's description carries the same text.

**Catalogue items.** Three columns (Foundation, Platform, Apps), 32px gap; each column title carries a 4px top rule in `--c`. An item is a 30px icon column and text, 1px `--line` bottom divider: name with the version right-aligned, pitch, and an optional "Brings" line.

**Steps.** Three columns, each a 4px `--ink` top rule, a mono "0N" counter before a 24px name, and `--muted` text.

**Prompt cards.** 16px radius, 18px 20px 20px padding, 1px `--line` ring. The solid card is `--surface`; the `soft` card is transparent with an inset ring and holds an example, not an action.

**Primary button.** `--act` on `--act-ink`, 10px radius, min 44px tall, min width 14.5em so "Copied" does not shrink it. Hover: `brightness(1.15)`. One per card.

**Footer.** Flex row, 28px gap, top hairline, `--muted` 15px links; the brand at 16px pushes the links right.

**The Ring Rule.** Outlines are `box-shadow` rings (`0 0 0 1px`), never borders, except the dashed host slab and the solid top rules.

**The Thickness Rule.** A hard offset shadow appears only as a slab's edge in `--c`. It is drawing geometry, never a card or button style.

## Interaction

- **Tile hover and focus.** The tile fills `--lit`, rises `translateZ(18px)`, gets a 2px `--f` ring and a short shadow (.18s ease). The same layer's name in the label lights too (`.lit`). Focus ring everywhere else: 3px `--f`, 2px offset.
- **Callout.** Pointer enter or focus on a tile or name fills the callout from the catalogue entry and moves it to the hovered level's top plus 60px (`top .25s ease`). The last layer stays shown.
- **Jump.** A tile or name click goes to `#layer-<id>`; smooth scroll unless reduced motion. The `:target` item gets `--surface`, a 2px `--f` ring and 8px left padding.
- **Copy.** Both copy buttons write the same prompt, read "Copied" with `--f` fill for 2s, then restore. A failed clipboard write changes nothing.
- **Load.** Slots explode from a collapsed stack: `translateY((3 - --i) * 150px)` to rest over .9s `cubic-bezier(.2,.7,.2,1)`, 40ms stagger per level; labels fade in from 8px left after .55s. All of it, and the callout transition, sits inside `prefers-reduced-motion: no-preference`.
- **1260px.** The callout hides; the label column narrows to 340px.
- **960px.** `--pad` 28px; the hero stacks; the catalogue goes to two columns with Apps spanning both.
- **760px.** `--pad` 20px; two nav links hide; each level becomes one column, the slot 176px tall with the slab centred at `scale(.58)`; leader lines, dots and guides hide; catalogue, steps and prompts go to one column.

## How to change it

- Markup and the inline script: [src/template.html](src/template.html). Styling and tokens: [styles.css](styles.css). Which layers, their group, icon and pitch: [src/layers.ts](src/layers.ts).
- Rebuild from the repo root with `bun site/build.ts`. Versions and "Brings" come from each layer's `package.json`; icons from `@iconify-json/lucide`.
- Never edit [index.html](index.html); the build overwrites it.
- A new group green, a new slab, or a fourth group changes the drawing: update the Three Greens Rule here first.
