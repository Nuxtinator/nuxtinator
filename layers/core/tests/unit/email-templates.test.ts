// Whatever a template is given ends up in its HTML as text, never as markup.
// The one exception is the notification template's `message`, which is HTML
// its caller has already built and escaped.
import { describe, it, expect } from 'vitest'
import { emailTemplates, renderEmailTemplate } from '../../server/utils/email-templates'

const HOSTILE = '"><img src=x onerror=alert(1)><a href=\'https://evil.example/?a=1&b=2\'>'
const ESCAPED = '&quot;&gt;&lt;img src=x onerror=alert(1)&gt;&lt;a href=&#39;https://evil.example/?a=1&amp;b=2&#39;&gt;'

// Every field a template reads comes back hostile.
function hostileData(trusted: Record<string, string> = {}) {
  return new Proxy(trusted, { get: (target, key) => typeof key === 'string' ? target[key] ?? HOSTILE : undefined })
}

describe('email templates', () => {
  it.each(Object.keys(emailTemplates) as (keyof typeof emailTemplates)[])('%s escapes every value it is given', (name) => {
    const { html } = renderEmailTemplate(name, hostileData(name === 'notification' ? { message: 'ok' } : {}))

    expect(html).toContain(ESCAPED)
    expect(html).not.toContain('<img')
    expect(html).not.toContain('onerror=alert(1)>')
    expect(html).not.toContain('evil.example/?a=1&b=2')
  })
})
