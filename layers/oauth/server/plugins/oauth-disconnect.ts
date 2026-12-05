// Disconnects every connected app of an account that may have been in someone
// else's hands: after a password reset and after "sign out everywhere". A
// connected app holds tokens of its own, which signing sessions out doesn't end.
// A person removed from an org loses the apps they connected there.
import { revokeAllConnectedApps, revokeOrgConnectedApps } from '../utils/oauth-revoke'
import { logOauthEvent, OAUTH_EVENTS } from '../utils/oauth-audit'

async function disconnect(userId: string, reason: string, orgId?: string): Promise<void> {
  try {
    const result = orgId
      ? await revokeOrgConnectedApps(userId, orgId, reason)
      : await revokeAllConnectedApps(userId, reason)
    if (result.consentsRevoked === 0 && result.familiesRevoked === 0) return
    logOauthEvent({
      event: OAUTH_EVENTS.CONSENT_REVOKED,
      userId,
      metadata: { reason, ...(orgId ? { org_id: orgId } : {}), consents_revoked: result.consentsRevoked, families_revoked: result.familiesRevoked }
    })
  } catch (err) {
    console.error(`[oauth-layer] disconnecting connected apps (${reason}) failed:`, err)
  }
}

export default defineNitroPlugin((nitroApp) => {
  nitroApp.hooks.hook('user.password.reset', ({ userId }) => disconnect(userId, 'password_reset'))
  nitroApp.hooks.hook('user.sessions.revoked', ({ userId }) => disconnect(userId, 'sessions_revoked'))
  nitroApp.hooks.hook('membership.deleted', ({ userId, orgId }) => disconnect(userId, 'membership_removed', orgId))
})
