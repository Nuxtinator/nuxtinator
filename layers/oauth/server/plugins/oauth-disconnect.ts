// Disconnects every connected app of an account that may have been in someone
// else's hands: after a password reset and after "sign out everywhere". A
// connected app holds tokens of its own, which signing sessions out doesn't end.
// A person removed from an org keeps their connected apps, so the removal logs
// which ones they still hold.
import { db } from '#core/server/utils/database'
import { revokeAllConnectedApps } from '../utils/oauth-revoke'
import { logOauthEvent, OAUTH_EVENTS } from '../utils/oauth-audit'

async function disconnect(userId: string, reason: string): Promise<void> {
  try {
    const result = await revokeAllConnectedApps(userId, reason)
    if (result.consentsRevoked === 0 && result.familiesRevoked === 0) return
    logOauthEvent({
      event: OAUTH_EVENTS.CONSENT_REVOKED,
      userId,
      metadata: { reason, consents_revoked: result.consentsRevoked, families_revoked: result.familiesRevoked }
    })
  } catch (err) {
    console.error(`[oauth-layer] disconnecting connected apps (${reason}) failed:`, err)
  }
}

async function logKeptConnections(userId: string, orgId: string): Promise<void> {
  try {
    const families = await db
      .selectFrom('oauth_token_families')
      .select(['family_id', 'client_id'])
      .where('user_id', '=', userId)
      .where('revoked', '=', false)
      .execute()
    if (families.length === 0) return
    logOauthEvent({
      event: OAUTH_EVENTS.MEMBER_REMOVED,
      userId,
      metadata: {
        org_id: orgId,
        client_ids: [...new Set(families.map(f => f.client_id))],
        family_ids: families.map(f => f.family_id)
      }
    })
  } catch (err) {
    console.error('[oauth-layer] logging connected apps of a removed member failed:', err)
  }
}

export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('user.password.reset', ({ userId }) => disconnect(userId, 'password_reset'))
  nitroApp.hooks.hook('user.sessions.revoked', ({ userId }) => disconnect(userId, 'sessions_revoked'))
  nitroApp.hooks.hook('membership.deleted', ({ userId, orgId }) => logKeptConnections(userId, orgId))
})
