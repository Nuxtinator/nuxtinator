import { withOrgPermission } from '#tenant/server'
import { logEvent } from '#core/server/utils/activity-logger'
import { validateSlug } from '#core/app/utils/slug'
import { afterCommit } from '#core/server/utils/after-commit'
import { assertHostOrgRules, emitOrgUpdated } from '../../../../utils/org-identity'

// Edit org name / slug. Slug change is a hard cutover — no redirects.
export default defineEventHandler(async (event) => {
  return await withOrgPermission(event, 'org.settings.write', async (tx, ctx) => {
    const body = await readBody(event)
    const next: { name?: string, slug?: string, updated_at: string } = {
      updated_at: new Date().toISOString()
    }

    if (typeof body?.name === 'string') {
      const name = body.name.trim()
      if (name.length < 2) {
        throw createError({ statusCode: 400, statusMessage: 'Name must be at least 2 characters.' })
      }
      next.name = name
    }
    if (typeof body?.slug === 'string') {
      const slug = body.slug.trim()
      const slugError = validateSlug(slug)
      if (slugError) {
        throw createError({ statusCode: 400, statusMessage: slugError })
      }
      next.slug = slug
    }

    if (!next.name && !next.slug) {
      return { id: ctx.orgId, slug: ctx.orgSlug, name: ctx.orgName }
    }

    const current = { id: ctx.orgId, name: ctx.orgName, slug: ctx.orgSlug }
    await assertHostOrgRules(next, current)

    try {
      await tx
        .updateTable('orgs')
        .set(next)
        .where('id', '=', ctx.orgId)
        .execute()
    } catch (err: unknown) {
      if ((err as { code?: string })?.code === '23505') {
        throw createError({ statusCode: 409, statusMessage: 'That slug is already in use' })
      }
      throw err
    }

    // Pass `tx` so activity_logs.org_id gets the active org stamped via the
    // `current_org_id()` DEFAULT (the GUC is only set inside the txn).
    // Without this, the org-side audit log can't see the row.
    logEvent({
      eventType: 'org_updated',
      userId: ctx.userId,
      metadata: { orgId: ctx.orgId, changes: next }
    }, tx).catch(() => {})

    const updated = { slug: next.slug ?? ctx.orgSlug, name: next.name ?? ctx.orgName }
    await afterCommit(tx, () => emitOrgUpdated(current, updated))

    return { id: ctx.orgId, ...updated }
  })
})
