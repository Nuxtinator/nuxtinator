// The emails a person who sent feedback receives: a message from the team,
// which leads with the message and quotes their original feedback underneath
// the way a mail client quotes a thread, and the note that their feedback
// arrived. Both link to their own page, where they can follow and answer.

import type { FeedbackSubmission } from '../database/schema'

export interface FeedbackReplyEmailInput {
  message: string
  senderName: string
  appName: string
  /** The item's type key (`idea` orders the quote idea first). */
  type: string
  submission: FeedbackSubmission
  submittedAt: Date | null
  /** The person's own feedback page. */
  linkUrl: string
  /** Whether replying to the email reaches the team. */
  replyByEmail: boolean
}

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function htmlLines(s: string): string {
  return escapeHtml(s).replace(/\r?\n/g, '<br>')
}

// What the person wrote, labeled and ordered the way the widget asked for it:
// a bug leads with its problem, an idea with the idea itself.
export function originalFeedbackParts(type: string, submission: FeedbackSubmission): { label: string, text: string }[] {
  const problem = submission.problem_description?.trim() ?? ''
  const fix = submission.suggested_fix?.trim() ?? ''
  const parts = type === 'idea'
    ? [{ label: 'Idea', text: fix }, { label: 'Problem it solves', text: problem }]
    : [{ label: 'Problem', text: problem }, { label: 'Suggested solution', text: fix }]
  return parts.filter(p => p.text)
}

function submittedOn(at: Date | null): string {
  if (!at || isNaN(at.getTime())) return ''
  return at.toLocaleString('en-US', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' }) + ' UTC'
}

function linkBlock(linkUrl: string, replyByEmail: boolean): { html: string, text: string } {
  const lead = replyByEmail
    ? 'Reply to this email to answer, or see all your open feedback here:'
    : 'To answer, or to see all your open feedback, open your feedback page:'
  return {
    html: `<p style="margin: 20px 0 0 0;">${escapeHtml(lead)}<br><a href="${escapeHtml(linkUrl)}" style="color: #007f45;">${escapeHtml(linkUrl)}</a></p>`,
    text: `${lead}\n${linkUrl}`
  }
}

function quoteText(parts: { label: string, text: string }[], extra: string[] = []): string {
  return parts
    .flatMap(p => [`${p.label}:`, ...p.text.split(/\r?\n/), ''])
    .concat(extra)
    .map(line => (line ? `> ${line}` : '>'))
    .join('\n')
}

function quoteHtml(parts: { label: string, text: string }[]): string {
  return parts
    .map(p => `<p style="margin: 0 0 12px 0;"><strong>${escapeHtml(p.label)}</strong><br>${htmlLines(p.text)}</p>`)
    .join('')
}

export function buildFeedbackReplyEmail(input: FeedbackReplyEmailInput): { html: string, text: string } {
  const parts = originalFeedbackParts(input.type, input.submission)
  const when = submittedOn(input.submittedAt)
  const wrote = when ? `On ${when}, you wrote:` : 'You wrote:'
  const pageUrl = input.submission.page_url ?? ''
  const footer = input.appName
    ? `Sent by ${input.senderName} (${input.appName}) in reply to your feedback.`
    : `Sent by ${input.senderName} in reply to your feedback.`
  const link = linkBlock(input.linkUrl, input.replyByEmail)
  const pageHtml = pageUrl
    ? `<p style="margin: 0; font-size: 12px;">Page: ${escapeHtml(pageUrl)}</p>`
    : ''
  const quoted = parts.length > 0
    ? `<div style="margin-top: 24px; border-left: 4px solid #e5e7eb; padding: 4px 0 4px 16px; color: #4b5563;">
        <p style="margin: 0 0 12px 0; font-size: 13px;">${escapeHtml(wrote)}</p>
        ${quoteHtml(parts)}
        ${pageHtml}
      </div>`
    : ''

  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111827;">
      <div style="line-height: 1.6;">${htmlLines(input.message)}</div>
      ${link.html}
      <p style="margin: 24px 0 0 0; color: #6b7280; font-size: 12px;">${escapeHtml(footer)}</p>
      ${quoted}
    </div>
  `

  const text = parts.length > 0
    ? `${input.message}\n\n${link.text}\n\n${footer}\n\n${wrote}\n${quoteText(parts, pageUrl ? [`Page: ${pageUrl}`] : [])}\n`
    : `${input.message}\n\n${link.text}\n\n${footer}\n`

  return { html, text }
}

export interface FeedbackReceivedEmailInput {
  name: string
  appName: string
  projectName: string
  type: string
  submission: FeedbackSubmission
  linkUrl: string
}

export function buildFeedbackReceivedEmail(input: FeedbackReceivedEmailInput): { subject: string, html: string, text: string } {
  const where = input.projectName || input.appName
  const subject = where ? `We got your feedback on ${where}` : 'We got your feedback'
  const greeting = input.name ? `Hi ${input.name},` : 'Hi,'
  const body = 'Thank you for your feedback. The team will read it, and if they write back you\'ll get an email. You can follow it and answer on your feedback page:'
  const parts = originalFeedbackParts(input.type, input.submission)
  const quoted = parts.length > 0
    ? `<div style="margin-top: 24px; border-left: 4px solid #e5e7eb; padding: 4px 0 4px 16px; color: #4b5563;">${quoteHtml(parts)}</div>`
    : ''
  const html = `
    <div style="font-family: Arial, sans-serif; max-width: 600px; margin: 0 auto; padding: 20px; color: #111827;">
      <p style="margin: 0 0 12px 0;">${escapeHtml(greeting)}</p>
      <p style="margin: 0 0 12px 0; line-height: 1.6;">${escapeHtml(body)}<br><a href="${escapeHtml(input.linkUrl)}" style="color: #007f45;">${escapeHtml(input.linkUrl)}</a></p>
      ${quoted}
    </div>
  `
  const text = `${greeting}\n\n${body}\n${input.linkUrl}\n${parts.length > 0 ? `\n${quoteText(parts)}\n` : ''}`
  return { subject, html, text }
}
