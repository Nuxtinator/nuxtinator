// How a site's system email looks: the host's `app.config` `email` defaults,
// then the host admin's choices (a host setting), then an org's (an org setting,
// with the tenancy layer). The settings hold only the fields someone chose.
//
//   import { renderSystemEmailFor } from '#core/server/utils/email-look'
//   const { html, text } = await renderSystemEmailFor(orgId, {
//     title: 'We got your feedback',
//     greeting: 'Hi Ana,',
//     paragraphs: ['Thank you for your feedback.'],
//     details: [{ label: 'Problem', text: 'The button does nothing.' }],
//     action: { label: 'Open your feedback page', url }
//   })

import { withOrgScope } from '#tenant/server'
import { db } from './database'
import { getHostSetting, getSetting } from './settings-store'
import { codeEmailLook, mergeEmailLook, renderSystemEmail, type EmailLook, type EmailLookOverrides, type SystemEmailInput } from './email-layout'

export const EMAIL_LOOK_NAMESPACE = 'core'
export const SETTING_EMAIL_LOOK = 'email_look'

function tenancyEnabled(): boolean {
  try {
    return useRuntimeConfig().public.tenancy === true
  } catch {
    return false
  }
}

export async function getHostEmailLookOverrides(): Promise<EmailLookOverrides> {
  return await getHostSetting<EmailLookOverrides>(db, EMAIL_LOOK_NAMESPACE, SETTING_EMAIL_LOOK)
}

// An org's own choices; none without the tenancy layer, where the host's are
// the only ones.
export async function getOrgEmailLookOverrides(orgId: string | null): Promise<EmailLookOverrides> {
  if (!orgId || !tenancyEnabled()) return {}
  return await withOrgScope(orgId, tx => getSetting<EmailLookOverrides>(tx, EMAIL_LOOK_NAMESPACE, SETTING_EMAIL_LOOK))
}

// The look for mail sent on behalf of `orgId` (null: the host's). Never throws:
// a settings read that fails falls back to the code defaults.
export async function getEmailLook(orgId: string | null): Promise<EmailLook> {
  try {
    const [host, org] = await Promise.all([getHostEmailLookOverrides(), getOrgEmailLookOverrides(orgId)])
    return mergeEmailLook(codeEmailLook(), host, org)
  } catch (err) {
    console.warn('[email-look] using the default look:', (err as Error).message)
    return codeEmailLook()
  }
}

export async function renderSystemEmailFor(orgId: string | null, input: SystemEmailInput): Promise<{ html: string, text: string }> {
  return renderSystemEmail(input, await getEmailLook(orgId))
}
