// The routes behind the email look settings, for the host (`orgId` null, on
// /admin/email) and for an org (its email settings, through the tenancy
// layer). Callers check who may make the change first.

import type { H3Event } from 'h3'
import { z } from 'zod'
import { withOrgScope } from '#tenant/server'
import { db } from './database'
import { clearHostSetting, clearSetting, setHostSetting, setSetting } from './settings-store'
import { deleteStoredAvatar, uploadAvatarFromRequest } from './avatar'
import { AVATAR_MAX_MB, avatarTypesText, type AvatarType } from './avatar-image'
import { isPublicStorageConfigured } from './storage'
import { sendMail } from './mail'
import { getSiteUrl } from './site-url'
import { EMAIL_BANNERS, codeEmailLook, mergeEmailLook, parseEmailLookOverrides, renderSystemEmail, type EmailLook, type EmailLookOverrides } from './email-layout'
import { EMAIL_LOOK_NAMESPACE, SETTING_EMAIL_LOOK, getHostEmailLookOverrides, getOrgEmailLookOverrides } from './email-look'

// Email clients that show WebP are too few for a logo.
const LOGO_TYPES: readonly AvatarType[] = ['image/png', 'image/jpeg', 'image/gif']

async function readOverrides(orgId: string | null): Promise<EmailLookOverrides> {
  return orgId ? await getOrgEmailLookOverrides(orgId) : await getHostEmailLookOverrides()
}

async function writeOverrides(orgId: string | null, value: EmailLookOverrides): Promise<void> {
  const empty = Object.keys(value).length === 0
  if (!orgId) {
    if (empty) await clearHostSetting(db, EMAIL_LOOK_NAMESPACE, SETTING_EMAIL_LOOK)
    else await setHostSetting(db, EMAIL_LOOK_NAMESPACE, SETTING_EMAIL_LOOK, value)
    return
  }
  await withOrgScope(orgId, async (tx) => {
    if (empty) await clearSetting(tx, EMAIL_LOOK_NAMESPACE, SETTING_EMAIL_LOOK)
    else await setSetting(tx, EMAIL_LOOK_NAMESPACE, SETTING_EMAIL_LOOK, value)
  })
}

// What this scope starts from: the code defaults, plus the host's choices for an org.
async function inheritedLook(orgId: string | null): Promise<EmailLook> {
  return orgId ? mergeEmailLook(codeEmailLook(), await getHostEmailLookOverrides()) : codeEmailLook()
}

function siteName(): string {
  return String(useRuntimeConfig().appName || process.env.APP_NAME || '') || 'App'
}

export async function readMailLook(orgId: string | null) {
  const [inherited, overrides] = await Promise.all([inheritedLook(orgId), readOverrides(orgId)])
  return {
    inherited: { ...inherited, name: inherited.name || siteName() },
    overrides,
    logoUpload: {
      can_upload: isPublicStorageConfigured(),
      max_mb: AVATAR_MAX_MB,
      types: [...LOGO_TYPES],
      types_text: avatarTypesText(LOGO_TYPES)
    }
  }
}

const Fields = z.object({
  name: z.string().trim().max(80, 'Keep the name under 80 characters').nullable().optional(),
  color: z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'Choose a colour like #1f6f43').nullable().optional().or(z.literal('')),
  footer: z.string().trim().max(500, 'Keep the footer under 500 characters').nullable().optional(),
  banner: z.enum(EMAIL_BANNERS).nullable().optional().or(z.literal(''))
})

function draftFrom(body: unknown): Pick<EmailLookOverrides, 'name' | 'color' | 'footer' | 'banner'> {
  const parsed = Fields.safeParse(body)
  if (!parsed.success) throw createError({ statusCode: 400, statusMessage: parsed.error.issues[0]?.message ?? 'Invalid body' })
  return parseEmailLookOverrides(parsed.data)
}

// Replaces the scope's name, colour, footer and banner; an empty field goes back to
// what the scope inherits. The logo has its own routes.
export async function saveMailLook(event: H3Event, orgId: string | null) {
  const draft = draftFrom(await readBody(event))
  const current = await readOverrides(orgId)
  await writeOverrides(orgId, parseEmailLookOverrides({ ...draft, logoUrl: current.logoUrl }))
  return await readMailLook(orgId)
}

export async function uploadMailLogo(event: H3Event, orgId: string | null) {
  const uploaded = await uploadAvatarFromRequest(event, LOGO_TYPES)
  let previous: string | null | undefined
  try {
    const current = await readOverrides(orgId)
    previous = current.logoUrl
    await writeOverrides(orgId, { ...current, logoUrl: uploaded.url })
  } catch (err) {
    await deleteStoredAvatar(uploaded.url)
    throw err
  }
  if (previous && previous !== uploaded.url) await deleteStoredAvatar(previous)
  return await readMailLook(orgId)
}

export async function removeMailLogo(orgId: string | null) {
  const { logoUrl, ...rest } = await readOverrides(orgId)
  await writeOverrides(orgId, rest)
  if (logoUrl) await deleteStoredAvatar(logoUrl)
  return await readMailLook(orgId)
}

function sampleEmail(look: EmailLook) {
  return renderSystemEmail({
    title: 'How your email looks',
    greeting: 'Hi Ana,',
    paragraphs: ['This is how password resets, invitations and other notices look when they come from you.'],
    details: [{ label: 'Details', text: 'A box like this holds details, such as what someone wrote.' }],
    action: { label: 'Open the site', url: getSiteUrl() }
  }, look)
}

// The sample email in the scope's look, with the given unsaved name, colour,
// footer and banner in place of the saved ones.
export async function previewMailLook(event: H3Event, orgId: string | null) {
  const draft = draftFrom(await readBody(event))
  const [inherited, current] = await Promise.all([inheritedLook(orgId), readOverrides(orgId)])
  const look = mergeEmailLook(inherited, parseEmailLookOverrides({ ...draft, logoUrl: current.logoUrl }))
  return { html: sampleEmail(look).html }
}

// Sends the sample, in the saved look, to the person asking.
export async function sendMailLookTest(orgId: string | null, userId: string) {
  const user = await db.selectFrom('users').select('email').where('id', '=', userId).executeTakeFirst()
  if (!user?.email) throw createError({ statusCode: 400, statusMessage: 'Your account has no email address' })
  const look = mergeEmailLook(await inheritedLook(orgId), await readOverrides(orgId))
  const { html, text } = sampleEmail(look)
  const result = await sendMail({ stream: 'system', orgId, to: user.email, subject: 'How your email looks', html, text })
  return { to: user.email, result }
}
