// Core's email templates. Each says what its email says; the layout
// (email-layout.ts) owns the markup and the plain text, and escapes every value.
// A host changes a template's wording, or adds one, with `registerEmailTemplate`.
import { renderSystemEmail, type EmailContent, type EmailLook, type EmailSection } from './email-layout'

export interface EmailTemplateData {
  appName?: string
  userName?: string
  userEmail?: string
  timestamp?: string
  environment?: string
  [key: string]: any
}

export interface EmailTemplate {
  subject: string | ((data: EmailTemplateData) => string)
  /** The email's content; `title` defaults to the subject. */
  content: (data: EmailTemplateData) => Omit<EmailContent, 'title'> & { title?: string }
}

export function defineEmailTemplate(template: EmailTemplate): EmailTemplate {
  return template
}

const IGNORE = 'If you weren\'t expecting this email, you can safely ignore it.'

export const testEmailTemplate = defineEmailTemplate({
  subject: 'Test Email',
  content: data => ({
    greeting: `Hello ${data.userName || 'User'}!`,
    paragraphs: [`This is a test email from ${data.appName || 'the application'}. If you're receiving this, the email system is working correctly.`],
    details: [
      { label: 'Sent to', text: String(data.userEmail || 'Unknown') },
      { label: 'Timestamp', text: String(data.timestamp || 'Unknown') },
      { label: 'Environment', text: String(data.environment || 'Unknown') }
    ]
  })
})

export const welcomeEmailTemplate = defineEmailTemplate({
  subject: 'Welcome!',
  content: data => ({
    greeting: `Welcome ${data.userName || 'User'}!`,
    paragraphs: [
      `Thank you for joining ${data.appName || 'us'}! We're excited to have you on board.`,
      'If you have any questions or run into any issues, don\'t hesitate to reach out.'
    ]
  })
})

// `message` (plain text, with `messageTitle` as its label) or `sections` (lists
// of links) carry the notifications; `intro` replaces the opening line.
export const notificationEmailTemplate = defineEmailTemplate({
  subject: 'New Notification',
  content: data => ({
    greeting: `Hello ${data.userName || 'User'}!`,
    paragraphs: [data.intro || `You have a new notification from ${data.appName || 'the application'}.`],
    details: data.message ? [{ label: data.messageTitle, text: String(data.message) }] : undefined,
    sections: data.sections as EmailSection[] | undefined,
    action: data.actionUrl ? { label: data.actionText || 'View Details', url: data.actionUrl } : undefined
  })
})

export const bulkEmailTemplate = defineEmailTemplate({
  subject: 'Admin Message',
  content: data => ({
    greeting: `Hello ${data.userName || 'User'}!`,
    paragraphs: [data.message || 'No message provided'],
    action: data.actionUrl ? { label: data.actionText || 'Learn More', url: data.actionUrl } : undefined
  })
})

export const verificationEmailTemplate = defineEmailTemplate({
  subject: 'Verify Your Email Address',
  content: data => ({
    greeting: `Hello ${data.userName || 'User'}!`,
    paragraphs: [`Thank you for registering with ${data.appName || 'us'}! To complete your registration, please verify your email address by clicking the button below.`],
    action: { label: 'Verify Email Address', url: data.verificationUrl || '#' },
    footnote: 'This link will expire in 24 hours. If you didn\'t create an account, you can safely ignore this email.'
  })
})

export const emailChangeVerificationTemplate = defineEmailTemplate({
  subject: 'Confirm Your New Email Address',
  content: data => ({
    greeting: `Hello ${data.userName || 'User'}!`,
    paragraphs: [[
      'You requested to change your email address from ',
      { text: data.oldEmail || 'your current email', strong: true },
      ' to ',
      { text: data.newEmail || 'a new email', strong: true },
      '.'
    ]],
    action: { label: 'Confirm Email Change', url: data.verificationUrl || '#' },
    footnote: 'This link will expire in 1 hour, and works only while you are signed in to your account. If you didn\'t request this change, you can safely ignore this email.'
  })
})

// Goes to the address an account had before its email changed.
export const emailChangedEmailTemplate = defineEmailTemplate({
  subject: 'Your Email Address Was Changed',
  content: data => ({
    greeting: `Hello ${data.userName || 'User'}!`,
    paragraphs: [[
      `The email address on your ${data.appName || ''} account was changed from `,
      { text: data.oldEmail || 'this address', strong: true },
      ' to ',
      { text: data.newEmail || 'a new address', strong: true },
      '.'
    ]],
    footnote: 'If you made this change, there is nothing more to do. If you didn\'t, contact us right away.'
  })
})

// Goes to an address someone tried to register that already has an account.
export const accountExistsEmailTemplate = defineEmailTemplate({
  subject: 'You Already Have an Account',
  content: data => ({
    greeting: 'Hello!',
    paragraphs: [
      `Someone tried to create a ${data.appName || ''} account with this email address, but it already has one. You can sign in with it instead.`,
      'If you can\'t sign in, because you forgot your password or never confirmed this address, reset your password. That also confirms the address.',
      [{ text: 'Reset your password', url: data.resetUrl || '#' }]
    ],
    action: { label: 'Sign In', url: data.loginUrl || '#' },
    footnote: 'If this wasn\'t you, you can safely ignore this email.'
  })
})

export const inviteEmailTemplate = defineEmailTemplate({
  subject: 'You\'ve been invited',
  content: data => ({
    greeting: `Hello ${data.userName || 'there'}!`,
    paragraphs: [
      `${data.inviterName ? `${data.inviterName} has invited you` : 'You have been invited'} to join ${data.orgName || data.appName || 'the application'}.`,
      'Click the button below to accept the invitation and set up your account.'
    ],
    action: { label: 'Accept Invitation', url: data.inviteUrl || '#' },
    footnote: `This invitation will expire in 7 days. ${IGNORE}`
  })
})

// A user shared a personal item. `sharedIn` is the personal app's title.
export const shareInviteEmailTemplate = defineEmailTemplate({
  subject: 'Something was shared with you',
  content: data => ({
    greeting: 'Hello!',
    paragraphs: [[
      `${data.inviterName || 'Someone'} shared `,
      data.itemLabel ? { text: data.itemLabel, strong: true } : 'something',
      ` with you in ${data.sharedIn || data.appName || 'the application'}.`
    ]],
    action: { label: 'Open it', url: data.inviteUrl || '#' },
    footnote: `This link expires in 7 days. ${IGNORE}`
  })
})

export const passwordResetEmailTemplate = defineEmailTemplate({
  subject: 'Reset Your Password',
  content: data => ({
    greeting: `Hello ${data.userName || 'User'}!`,
    paragraphs: [`You requested to reset your password for your ${data.appName || ''} account.`],
    action: { label: 'Reset Password', url: data.resetUrl || '#' },
    footnote: 'This link will expire in 1 hour. If you didn\'t request a password reset, you can safely ignore this email.'
  })
})

export const emailTemplates = {
  test: testEmailTemplate,
  welcome: welcomeEmailTemplate,
  notification: notificationEmailTemplate,
  bulk: bulkEmailTemplate,
  verification: verificationEmailTemplate,
  emailChangeVerification: emailChangeVerificationTemplate,
  emailChanged: emailChangedEmailTemplate,
  accountExists: accountExistsEmailTemplate,
  passwordReset: passwordResetEmailTemplate,
  invite: inviteEmailTemplate,
  shareInvite: shareInviteEmailTemplate
}

export type CoreEmailTemplateName = keyof typeof emailTemplates
export type EmailTemplateName = CoreEmailTemplateName | (string & {})

const registeredTemplates = new Map<string, EmailTemplate>()

// Replaces one of core's templates, or adds one, for every email sent with it.
// Call from a Nitro plugin; null restores core's.
export function registerEmailTemplate(name: EmailTemplateName, template: EmailTemplate | null): void {
  if (template) registeredTemplates.set(name, template)
  else registeredTemplates.delete(name)
}

export function getEmailTemplate(name: EmailTemplateName): EmailTemplate | undefined {
  return registeredTemplates.get(name) ?? (emailTemplates as Record<string, EmailTemplate>)[name]
}

export function renderEmailTemplate(
  templateName: EmailTemplateName,
  data: EmailTemplateData,
  look?: EmailLook
): { subject: string, html: string, text: string } {
  const template = getEmailTemplate(templateName)
  if (!template) {
    throw new Error(`Email template '${templateName}' not found`)
  }
  const subject = typeof template.subject === 'function' ? template.subject(data) : template.subject
  const content = template.content(data)
  return { subject, ...renderSystemEmail({ ...content, title: content.title || subject }, look) }
}
