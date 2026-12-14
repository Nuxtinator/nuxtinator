// Whatever a template is given ends up in its HTML as text, never as markup, and
// a host's wording or layout replaces core's for every email.
import { afterEach, describe, it, expect } from 'vitest'
import { emailTemplates, registerEmailTemplate, renderEmailTemplate } from '../../server/utils/email-templates'
import { registerEmailLayout, renderEmailText } from '../../server/utils/email-layout'

const HOSTILE = '"><img src=x onerror=alert(1)><a href=\'https://evil.example/?a=1&b=2\'>'
const ESCAPED = '&quot;&gt;&lt;img src=x onerror=alert(1)&gt;&lt;a href=&#39;https://evil.example/?a=1&amp;b=2&#39;&gt;'

// Every field a template reads comes back hostile.
function hostileData(trusted: Record<string, unknown> = {}) {
  return new Proxy(trusted, { get: (target, key) => typeof key === 'string' ? target[key] ?? HOSTILE : undefined })
}

describe('email templates', () => {
  it.each(Object.keys(emailTemplates) as (keyof typeof emailTemplates)[])('%s escapes every value it is given', (name) => {
    const sections = [{ heading: HOSTILE, lists: [{ heading: HOSTILE, items: [{ text: HOSTILE, url: HOSTILE }] }] }]
    const { html } = renderEmailTemplate(name, hostileData(name === 'notification' ? { sections } : {}))

    expect(html).toContain(ESCAPED)
    expect(html).not.toContain('<img')
    expect(html).not.toContain('onerror=alert(1)>')
    expect(html).not.toContain('evil.example/?a=1&b=2')
  })
})

describe('email template registry', () => {
  afterEach(() => {
    registerEmailTemplate('passwordReset', null)
    registerEmailTemplate('digestNote', null)
    registerEmailLayout(null)
  })

  it('builds the plain text from the same content as the HTML', () => {
    const { html, text } = renderEmailTemplate('accountExists', { appName: 'Go', loginUrl: 'https://go.example/login', resetUrl: 'https://go.example/reset' })
    expect(html).toContain('<a href="https://go.example/reset"')
    expect(text).toContain('Reset your password (https://go.example/reset)')
    expect(text).toContain('Sign In: https://go.example/login')
  })

  it('renders a whole document that mail clients keep light', () => {
    const { html } = renderEmailTemplate('passwordReset', { resetUrl: 'https://go.example/r' })
    expect(html.startsWith('<!DOCTYPE html>')).toBe(true)
    expect(html).toContain('<meta name="color-scheme" content="light">')
    expect(html).toContain('<title>Reset Your Password</title>')
  })

  it('lets a host change one template\'s wording, keeping the rest of it', () => {
    const core = emailTemplates.passwordReset
    registerEmailTemplate('passwordReset', {
      subject: data => `Reset your ${data.appName} password`,
      content: data => ({ ...core.content(data), preview: 'Your link is inside.', footnote: 'Ask us if this wasn\'t you.' })
    })
    const { subject, html, text } = renderEmailTemplate('passwordReset', { appName: 'Go', resetUrl: 'https://go.example/r' })
    expect(subject).toBe('Reset your Go password')
    expect(html).toContain('Ask us if this wasn&#39;t you.')
    expect(html).toContain('Your link is inside.</div>')
    expect(text).toContain('Reset Password: https://go.example/r')
    expect(text).not.toContain('expire in 1 hour')
  })

  it('adds a template under a new name', () => {
    registerEmailTemplate('digestNote', { subject: 'Weekly note', content: () => ({ paragraphs: ['Hi.'] }) })
    expect(renderEmailTemplate('digestNote', {}).subject).toBe('Weekly note')
  })

  it('sends every template through a host\'s layout', () => {
    registerEmailLayout((content, { look }) => ({
      html: `<main data-color="${look.color}">${content.title}</main>`,
      text: renderEmailText(content, look)
    }))
    for (const name of Object.keys(emailTemplates) as (keyof typeof emailTemplates)[]) {
      const { subject, html } = renderEmailTemplate(name, { resetUrl: 'https://go.example/r' })
      expect(html).toBe(`<main data-color="#111827">${subject}</main>`)
    }
  })
})
