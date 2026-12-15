# Nuxtinator landing page

A one-page static site that explains Nuxtinator by showing its layers. Plain HTML and CSS with a few lines of inline JavaScript (copy button, tile callout); no framework and nothing to install to host it.

| File | What it is |
|---|---|
| `index.html` | The page. Generated, don't edit by hand. |
| `styles.css` | All styling, light and dark. |
| `logo.svg` | The logo, also used as the favicon. |
| `src/template.html` | The page's markup, with `{{PLACEHOLDERS}}` filled in by the build. |
| `src/layers.ts` | The layers the page lists: group, icon and the one-line pitch. |
| `build.ts` | Writes `index.html` from the template, `src/layers.ts`, and each layer's `package.json` (version and required layers). |
| `PRODUCT.md`, `DESIGN.md` | Who the page is for, and its design system. |

## Rebuild

After releasing a layer, or editing the template or a pitch, run from the repo root:

```bash
bun site/build.ts
```

It needs the monorepo's `node_modules` (icons come from `@iconify-json/lucide`). A new layer appears on the page only once it has an entry in `src/layers.ts`.

## Preview

```bash
cd site && python3 -m http.server 4719
```

Then open <http://localhost:4719>.

## Host

Any static host can serve the `site/` folder as-is (Cloudflare Pages, GitHub Pages, Netlify): build output directory `site`, no build command.
