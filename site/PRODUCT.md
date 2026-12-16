# Nuxtinator landing page

## What it is

A public, one-page site that explains Nuxtinator: a layer-based foundation for Nuxt apps. A project ships a small host (config, branding, its own pages) and pulls everything else (sign-in, admin, organizations, email, OAuth, MCP, and ready-made apps) from versioned layers in the Nuxtinator repo. To get a newer cut of a feature, the project bumps a ref.

## Who reads it

- Developers who build with Nuxt and want a working base for a SaaS or an internal tool.
- Gospel Ambition's own team and partner ministries checking what a new project gets for free.
- Small businesses in general, or the developers who build for them: a team that needs contacts, a shared inbox, files, messages and boards without assembling them from scratch.

They arrive from GitHub or a shared link, usually on a desktop, and want to know within a minute: what do I get, what is optional, and how do I start.

## What the page must do

1. Say in one line what Nuxtinator is: a small host on top of stacked layers.
2. Show the layers as a catalogue in three groups: Foundation (always on), Platform (optional), Apps (optional). Each layer shows its name, a one-line pitch, what it depends on, and its version.
3. End with how to start: a project is assembled by Claude Code from the README's instructions, and the page gives the prompt to paste.

## Layers to list

- Foundation, always on: core, mail.
- Platform, optional: tenancy, social-auth, oauth, mcp (needs oauth), ai, records, dev.
- Apps, optional: messages, videos, files, feedback (needs records and views), views (needs records), crm (needs records), inbox (needs crm), context, helpinator (needs ai and context), list-of-100.

## Constraints

- Plain static HTML and CSS: no build step, no database, no sign-in. Hostable on any static host.
- Its look is its own, built around the Nuxtinator logo (a green N, in three greens, on slate). It does not have to match the app's interface.
- Works on a phone as well as a desktop, in light and dark.
- Facts only: no invented customers, numbers or testimonials.

## Principles

- The layer catalogue is the product explanation; everything else on the page supports it.
- Optional means optional: the page makes clear what is always on and what a project chooses.
- Plain words over framework jargon in the pitch lines; technical names (package names, versions) are shown, not explained.
