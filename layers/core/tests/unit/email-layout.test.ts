// The system email layout escapes everything it is given, writes a plain text
// version with the same parts in the same order, and takes a site's look.
import { describe, it, expect } from 'vitest'
import { emailStylesFor, emailTextOn, mergeEmailLook, parseEmailLookOverrides, renderSystemEmail, type EmailBanner } from '../../server/utils/email-layout'

const HOSTILE = '"><img src=x onerror=alert(1)>'

describe('renderSystemEmail', () => {
  it('escapes every value, attributes included', () => {
    const { html } = renderSystemEmail({
      title: HOSTILE,
      brand: HOSTILE,
      greeting: HOSTILE,
      paragraphs: [HOSTILE],
      details: [{ label: HOSTILE, text: HOSTILE }],
      action: { label: HOSTILE, url: `https://example.com/${HOSTILE}` },
      footnote: HOSTILE
    })
    expect(html).not.toContain('<img')
    expect(html).toContain('&quot;&gt;&lt;img src=x onerror=alert(1)&gt;')
  })

  it('puts the brand in the banner and lays the parts out in order', () => {
    const { html, text } = renderSystemEmail({
      title: 'We got your feedback',
      brand: 'Prayer Tools',
      greeting: 'Hi Ana,',
      paragraphs: ['Thank you.'],
      details: [{ label: 'Problem', text: 'Line one\nLine two' }, { label: 'Empty', text: '  ' }],
      action: { label: 'Open your page', url: 'https://example.com/p' }
    })
    expect(html).toContain('Prayer Tools</h1>')
    expect(html).toContain('Line one<br>Line two')
    expect(html).not.toContain('Empty')
    expect(html.indexOf('Line one')).toBeLessThan(html.indexOf('Open your page'))
    expect(text).toBe('Hi Ana,\n\nThank you.\n\nProblem:\nLine one\nLine two\n\nOpen your page: https://example.com/p\n')
  })
})

describe('email look', () => {
  const base = { name: '', logoUrl: null, color: '#111827', footer: '', banner: 'logo_and_name' as const }

  it('keeps only well-formed overrides', () => {
    expect(parseEmailLookOverrides({ name: '  Prayer Tools ', color: 'red', logoUrl: 'javascript:alert(1)', footer: '   ', extra: 1 }))
      .toEqual({ name: 'Prayer Tools' })
    expect(parseEmailLookOverrides({ color: '#1F6F43', logoUrl: 'https://cdn.example.com/l.png' }))
      .toEqual({ color: '#1f6f43', logoUrl: 'https://cdn.example.com/l.png' })
    expect(parseEmailLookOverrides({ banner: 'logo_only' })).toEqual({ banner: 'logo_only' })
    expect(parseEmailLookOverrides({ banner: 'sideways' })).toEqual({})
    expect(parseEmailLookOverrides('nonsense')).toEqual({})
  })

  it('lets later overrides win, field by field', () => {
    expect(mergeEmailLook(base, { color: '#ff0000', footer: 'Host' }, { color: '#00ff00' }))
      .toEqual({ ...base, color: '#00ff00', footer: 'Host' })
  })

  it('picks readable text for the colour', () => {
    expect(emailTextOn('#111827')).toBe('#ffffff')
    expect(emailTextOn('#fde047')).toBe('#111827')
    const light = emailStylesFor({ ...base, color: '#fde047' })
    expect(light.button).toContain('color: #111827')
    expect(light.link).toContain('color: #111827')
    const dark = emailStylesFor({ ...base, color: '#1f6f43' })
    expect(dark.button).toContain('background-color: #1f6f43; color: #ffffff')
    expect(dark.link).toContain('color: #1f6f43')
  })

  it('shows the logo, name and footer, escaped, and the footer in the text', () => {
    const { html, text } = renderSystemEmail(
      { title: 'Hello', paragraphs: ['Body.'] },
      { name: 'Prayer <Tools>', logoUrl: 'https://cdn.example.com/l.png?a=1&b=2', color: '#1f6f43', footer: 'PO Box 1\nSpringfield', banner: 'logo_and_name' }
    )
    expect(html).toContain('<img src="https://cdn.example.com/l.png?a=1&amp;b=2"')
    expect(html).toContain('Prayer &lt;Tools&gt;</h1>')
    expect(html).toContain('background-color: #1f6f43')
    expect(html).toContain('PO Box 1<br>Springfield')
    expect(text).toBe('Body.\n\n--\nPO Box 1\nSpringfield\n')
  })

  it('lets an email\'s own brand head the banner over the look\'s name', () => {
    const { html } = renderSystemEmail({ title: 'T', brand: 'Feedback project' }, { ...base, name: 'Org' })
    expect(html).toContain('Feedback project</h1>')
    expect(html).not.toContain('Org</h1>')
  })

  describe('banner', () => {
    const logo = 'https://cdn.example.com/l.png'
    const render = (banner: EmailBanner, logoUrl: string | null = logo) =>
      renderSystemEmail({ title: 'Hello' }, { ...base, name: 'Org', logoUrl, banner }).html

    it('puts the logo above the name, centred', () => {
      const html = render('logo_and_name')
      expect(html.indexOf(logo)).toBeLessThan(html.indexOf('Org</h1>'))
      expect(html).not.toContain('<table')
    })

    it('puts the logo beside the name', () => {
      const html = render('logo_beside_name')
      expect(html).toContain('<table role="presentation"')
      expect(html).toContain('text-align: left;')
      expect(html.indexOf(logo)).toBeLessThan(html.indexOf('Org</h1>'))
    })

    it('shows the logo without the name, naming it in the alt text', () => {
      const html = render('logo_only')
      expect(html).toContain('alt="Org"')
      expect(html).not.toContain('Org</h1>')
      expect(html).toContain('Hello</p>')
    })

    it('leaves the logo out for the name only', () => {
      const html = render('name_only')
      expect(html).not.toContain(logo)
      expect(html).toContain('Org</h1>')
    })

    it('shows the name when there is no logo, whatever the choice', () => {
      for (const banner of ['logo_and_name', 'logo_beside_name', 'logo_only', 'name_only'] as const) {
        expect(render(banner, null)).toContain('Org</h1>')
      }
    })
  })
})
