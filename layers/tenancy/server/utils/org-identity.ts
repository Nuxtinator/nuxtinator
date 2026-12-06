// An org's name and slug: the host's extra rules for them (core's
// org-rules-registry) and the `org.updated` hook, shared by the routes that
// create an org or change either.
import { checkOrgNameRules, checkOrgSlugRules } from '#core/server/utils/org-rules-registry'

export interface OrgIdentity {
  id: string
  name: string
  slug: string
}

// Refuses (400) a new name or slug a host rule rejects. `current` is the org
// being changed, or null for one being created. A value the org already has
// isn't checked, so an org can be edited after the host tightens its rules.
export async function assertHostOrgRules(
  next: { name?: string, slug?: string },
  current: OrgIdentity | null
): Promise<void> {
  const ctx = { orgId: current?.id ?? null }
  const error
    = (next.name !== undefined && next.name !== current?.name ? await checkOrgNameRules(next.name, ctx) : null)
      ?? (next.slug !== undefined && next.slug !== current?.slug ? await checkOrgSlugRules(next.slug, ctx) : null)
  if (error) throw createError({ statusCode: 400, statusMessage: error })
}

// Fires `org.updated` when the name or slug differs from `previous`. Call it
// once the write has committed.
export async function emitOrgUpdated(previous: OrgIdentity, next: { name: string, slug: string }): Promise<void> {
  if (next.name === previous.name && next.slug === previous.slug) return
  try {
    await useNitroApp().hooks.callHook('org.updated', {
      orgId: previous.id,
      name: next.name,
      slug: next.slug,
      previousName: previous.name,
      previousSlug: previous.slug
    })
  } catch (err) {
    console.warn('[hook org.updated]', err)
  }
}
