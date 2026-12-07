// Default subscriber for `oauth:consent-granted`. Sends an
// anti-phishing email to the user any time a new OAuth client is
// authorised on their account ("X was just connected to your
// account — if this wasn't you, revoke immediately").
//
// Lives in the layer because the email is part of the OAuth
// security narrative, not a per-project feature. Consumer can opt
// out via `runtimeConfig.oauthDisableConsentGrantedEmail = true`
// and ship its own subscriber if it wants different copy/branding/
// localization.
//
// Failures are swallowed: an OAuth grant must never be blocked by
// the email path being down.

import { db } from '#core/server/utils/database'
import { sendEmail } from '#email'
import { renderSystemEmailFor } from '#core/server/utils/email-look'
import { tryGetOauthConfig } from '../utils/oauth-config'
import { oauthScopeLabel } from '../utils/oauth-scope-labels'
import type { OauthConsentGrantedPayload } from '../types'

function describeScope(scope: string): string {
  return oauthScopeLabel(scope).title
}

async function buildEmail(
  payload: OauthConsentGrantedPayload,
  displayName: string,
  profileUrl: string
): Promise<{ subject: string, html: string, text: string }> {
  const scopes = payload.scope.split(/\s+/).filter(Boolean)
  const dynamicTag = payload.dynamic ? ' (registered automatically via Dynamic Client Registration)' : ''
  const subject = `${payload.clientName} was just connected to your account`
  const { html, text } = await renderSystemEmailFor(null, {
    title: subject,
    greeting: `Hello ${displayName},`,
    paragraphs: [
      `You just authorized ${payload.clientName} to access your account${dynamicTag}.`,
      'If this wasn\'t you, revoke access immediately.'
    ],
    details: scopes.length > 0
      ? [{ label: 'Permissions granted', text: scopes.map(s => `• ${describeScope(s)} (${s})`).join('\n') }]
      : [],
    action: { label: 'Manage connected apps', url: profileUrl }
  })
  return { subject, html, text }
}

export default defineNitroPlugin((nitroApp) => {
  const cfg = useRuntimeConfig()

  // Consumer opt-out — set when the project ships its own subscriber
  // (e.g. branded HTML, localized copy, different transport).
  if (cfg.oauthDisableConsentGrantedEmail) return

  nitroApp.hooks.hook('oauth:consent-granted', async (payload: OauthConsentGrantedPayload) => {
    try {
      const user = await db
        .selectFrom('users')
        .select(['email', 'display_name'])
        .where('id', '=', payload.userId)
        .executeTakeFirst()

      if (!user?.email) {
        console.warn('[oauth-layer] consent-granted: user not found', payload.userId)
        return
      }

      const oauthCfg = tryGetOauthConfig()
      const issuer = oauthCfg?.issuer ?? ''
      const profileUrl = issuer ? `${issuer.replace(/\/$/, '')}/profile` : '/profile'

      const { subject, html, text } = await buildEmail(
        payload,
        user.display_name || 'there',
        profileUrl
      )

      await sendEmail({ to: user.email, subject, html, text })
    }
    catch (err) {
      console.error('[oauth-layer] consent-granted: failed to send email', err)
    }
  })
})
