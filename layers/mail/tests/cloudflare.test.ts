import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { __setCloudflareApi, CLOUDFLARE_INBOUND_WORKER, cloudflareProvider } from '../adapters/cloudflare'
import type { MailAccountRow, ProviderMessage, WebhookRequest } from '../kernel/types'

interface Seen { method: string, path: string, headers: IncomingMessage['headers'], body: string }
type Reply = { status: number, body?: unknown }

const seen: Seen[] = []
let reply: (req: Seen) => Reply = () => ({ status: 200, body: { success: true, errors: [], result: {} } })
let server: Server
let endpoint = ''

beforeAll(async () => {
  server = createServer((req: IncomingMessage, res: ServerResponse) => {
    const chunks: Buffer[] = []
    req.on('data', c => chunks.push(c as Buffer))
    req.on('end', () => {
      const s: Seen = { method: req.method ?? '', path: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks).toString('utf8') }
      seen.push(s)
      const r = reply(s)
      res.writeHead(r.status, { 'content-type': 'application/json' })
      res.end(r.body === undefined ? '' : JSON.stringify(r.body))
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
  __setCloudflareApi(endpoint)
})

afterAll(async () => {
  __setCloudflareApi(null)
  await new Promise<void>(resolve => server.close(() => resolve()))
})

beforeEach(() => {
  seen.length = 0
  reply = () => ({ status: 200, body: ok({}) })
})

const creds = () => ({ accountId: 'acct1', apiToken: 'cf-token' })
const account = {} as MailAccountRow
const urls = { events: 'https://app.test/api/mail/webhooks/a/t/events', inbound: 'https://app.test/api/mail/webhooks/a/t/inbound', inboundMime: 'https://app.test/api/mail/webhooks/a/t/inbound/mime' }

function ok(result: unknown) {
  return { success: true, errors: [], messages: [], result }
}

function err(code: number, message: string) {
  return { success: false, errors: [{ code, message }], messages: [], result: null }
}

function message(extra: Partial<ProviderMessage> = {}): ProviderMessage {
  return {
    from: { name: 'App', address: 'noreply@example.org' },
    domain: 'example.org',
    to: 'person@example.com',
    replyTo: null,
    subject: 'Hello',
    html: '<p>Hi</p>',
    text: 'Hi',
    messageId: '<abc@example.org>',
    headers: { 'Message-Id': '<abc@example.org>', 'X-Custom': 'yes' },
    attachments: [],
    correlation: { stream: 'account', orgId: 'org-1', ref: 'ref-1' },
    bypassProviderSuppression: false,
    signal: new AbortController().signal,
    ...extra
  }
}

const sent = (id = '<cf-1@example.org>', extra: Record<string, unknown> = {}) =>
  ok({ message_id: id, delivered: ['person@example.com'], queued: [], permanent_bounces: [], suppressed_recipients: [], ...extra })

// The account's zones and the zone's sending domains, by path.
function zoneApi(opts: { zones?: string[], sending?: { tag: string, name: string, enabled: boolean }[], dns?: unknown } = {}) {
  const zones = opts.zones ?? ['example.org']
  return (s: Seen): Reply | null => {
    if (s.path.startsWith('/zones?')) {
      const name = new URL(s.path, 'http://x').searchParams.get('name')
      return { status: 200, body: ok(zones.includes(name ?? '') ? [{ id: `zone-${name}`, name }] : []) }
    }
    if (/^\/zones\/[^/]+\/email\/sending\/subdomains$/.test(s.path) && s.method === 'GET') return { status: 200, body: ok(opts.sending ?? []) }
    if (s.path.endsWith('/dns/status')) return { status: 200, body: ok(opts.dns ?? { status: 'ready', records: [], errors: [] }) }
    return null
  }
}

describe('send', () => {
  beforeEach(() => {
    reply = () => ({ status: 200, body: sent() })
  })

  it('posts the kernel\'s MIME to send_raw and keeps its Message-Id, with Cloudflare\'s id as the provider id', async () => {
    const res = await cloudflareProvider.send(creds(), message({
      replyTo: 'reply@example.org',
      attachments: [{ filename: 'a.txt', contentType: 'text/plain', data: Buffer.from('hello') }]
    }))
    expect(res).toEqual({ status: 'sent', providerMessageId: '<cf-1@example.org>', messageId: '<abc@example.org>' })
    const [req] = seen
    expect(req).toMatchObject({ method: 'POST', path: '/accounts/acct1/email/sending/send_raw' })
    expect(req!.headers.authorization).toBe('Bearer cf-token')
    const body = JSON.parse(req!.body)
    expect(Object.keys(body).sort()).toEqual(['from', 'mime_message', 'recipients'])
    expect(body.from).toBe('noreply@example.org')
    expect(body.recipients).toEqual(['person@example.com'])
    expect(body.mime_message).toMatch(/^Message-ID: <abc@example\.org>$/mi)
    expect(body.mime_message).toMatch(/^X-Custom: yes$/m)
    expect(body.mime_message).toMatch(/^Reply-To: reply@example\.org$/m)
    expect(body.mime_message).toContain('filename=a.txt')
  })

  it('keeps the kernel\'s Message-Id when Cloudflare returns none', async () => {
    reply = () => ({ status: 200, body: ok({ delivered: [], queued: ['person@example.com'], permanent_bounces: [], suppressed_recipients: [] }) })
    expect(await cloudflareProvider.send(creds(), message())).toEqual({ status: 'sent', providerMessageId: null, messageId: '<abc@example.org>' })
  })

  it('sends the envelope from the sending domain when the From domain differs', async () => {
    await cloudflareProvider.send(creds(), message({ domain: 'mail.example.org' }))
    expect(JSON.parse(seen[0]!.body).from).toBe('noreply@mail.example.org')
  })

  it('a permanent bounce or a suppressed recipient in the result is a failure', async () => {
    reply = () => ({ status: 200, body: sent('<x@y>', { delivered: [], permanent_bounces: ['Person@example.com'] }) })
    expect(await cloudflareProvider.send(creds(), message())).toMatchObject({ status: 'failed', retryable: false, error: expect.stringContaining('permanent bounce') })
    reply = () => ({ status: 200, body: sent('<x@y>', { delivered: [], suppressed_recipients: ['person@example.com'] }) })
    expect(await cloudflareProvider.send(creds(), message())).toMatchObject({ status: 'failed', retryable: false, error: expect.stringContaining('suppression list') })
  })

  it('maps failures: a refused token is rejected, 429/409/5xx retry, the rest do not', async () => {
    reply = () => ({ status: 401, body: err(10101, 'email.sending.error.authentication.unauthorized') })
    expect(await cloudflareProvider.send(creds(), message())).toMatchObject({ status: 'failed', retryable: false, keyRejected: true })
    reply = () => ({ status: 403, body: err(10102, 'email.sending.error.authentication.forbidden') })
    expect(await cloudflareProvider.send(creds(), message())).toMatchObject({ status: 'failed', retryable: false, keyRejected: true })
    reply = () => ({ status: 403, body: err(10204, 'email.sending.error.email.sender_not_configured') })
    const unconfigured = await cloudflareProvider.send(creds(), message())
    expect(unconfigured).toMatchObject({ status: 'failed', retryable: false, error: expect.stringContaining('10204') })
    expect(unconfigured).not.toHaveProperty('keyRejected')
    reply = () => ({ status: 429, body: err(10004, 'email.sending.error.throttled') })
    expect(await cloudflareProvider.send(creds(), message())).toMatchObject({ status: 'failed', retryable: true })
    reply = () => ({ status: 409, body: err(10206, 'email.sending.error.email.sending_not_ready') })
    expect(await cloudflareProvider.send(creds(), message())).toMatchObject({ status: 'failed', retryable: true })
    reply = () => ({ status: 503, body: err(10100, 'email.sending.error.authentication.upstream') })
    expect(await cloudflareProvider.send(creds(), message())).toMatchObject({ status: 'failed', retryable: true })
    reply = () => ({ status: 400, body: err(10205, 'email.sending.error.email.recipient_suppressed') })
    expect(await cloudflareProvider.send(creds(), message())).toMatchObject({ status: 'failed', retryable: false })
  })

  it('fails without calling Cloudflare when the account ID or token is missing', async () => {
    expect(await cloudflareProvider.send({ apiToken: 't' }, message())).toMatchObject({ status: 'failed', keyRejected: true })
    expect(seen).toHaveLength(0)
  })
})

describe('verifyCredentials', () => {
  it('a schema refusal of an empty send proves the token may send; nothing is sent', async () => {
    const zones = zoneApi({ sending: [{ tag: 's1', name: 'example.org', enabled: true }] })
    reply = (s) => {
      if (s.path.endsWith('/send_raw')) return { status: 400, body: err(10001, 'email.sending.error.invalid_request_schema') }
      if (s.path.includes('/suppressions')) return { status: 200, body: ok([]) }
      return zones(s) ?? { status: 404 }
    }
    const res = await cloudflareProvider.verifyCredentials(creds(), 'example.org')
    expect(res).toEqual({ ok: true, capabilities: { send: true, suppressionLists: true, domains: true } })
    const probe = seen.find(s => s.path.endsWith('/send_raw'))!
    expect(JSON.parse(probe.body)).toEqual({})
    expect(seen.filter(s => s.method !== 'GET')).toHaveLength(1)
  })

  it('a token without the send permission can\'t send or manage anything', async () => {
    reply = () => ({ status: 403, body: err(10102, 'email.sending.error.authentication.forbidden') })
    const res = await cloudflareProvider.verifyCredentials(creds(), 'example.org')
    expect(res).toEqual({ ok: true, capabilities: { send: false, suppressionLists: false, domains: false } })
  })

  it('a rejected token, an unknown account and an account without Email Sending fail', async () => {
    reply = () => ({ status: 401, body: err(10101, 'unauthorized') })
    expect(await cloudflareProvider.verifyCredentials(creds())).toEqual({ ok: false, error: 'Cloudflare rejected the token' })
    reply = () => ({ status: 404, body: err(10000, 'not_found') })
    expect(await cloudflareProvider.verifyCredentials(creds())).toMatchObject({ ok: false, error: expect.stringContaining('no account') })
    reply = () => ({ status: 403, body: err(10105, 'not_entitled') })
    expect(await cloudflareProvider.verifyCredentials(creds())).toMatchObject({ ok: false, error: expect.stringContaining('Workers Paid') })
    reply = () => ({ status: 503, body: err(10100, 'upstream') })
    expect(await cloudflareProvider.verifyCredentials(creds())).toMatchObject({ ok: false, retryable: true })
  })

  it('a failed zone lookup leaves domain setup unknown instead of failing the check', async () => {
    reply = (s) => {
      if (s.path.endsWith('/send_raw')) return { status: 400, body: err(10001, 'invalid_request_schema') }
      if (s.path.includes('/suppressions')) return { status: 200, body: ok([]) }
      return { status: 502, body: err(10002, 'internal_server') }
    }
    expect(await cloudflareProvider.verifyCredentials(creds(), 'example.org')).toEqual({ ok: true, capabilities: { send: true, suppressionLists: true } })
  })

  it('fails for a domain Cloudflare can\'t send from: no zone, not onboarded, or sending not on yet', async () => {
    const probe = (zones: (s: Seen) => Reply | null) => (s: Seen): Reply => {
      if (s.path.endsWith('/send_raw')) return { status: 400, body: err(10001, 'invalid_request_schema') }
      if (s.path.includes('/suppressions')) return { status: 200, body: ok([]) }
      return zones(s) ?? { status: 404 }
    }
    reply = probe(zoneApi({ zones: [] }))
    expect(await cloudflareProvider.verifyCredentials(creds(), 'example.org')).toEqual({ ok: false, error: expect.stringContaining('no Cloudflare DNS zone') })
    reply = probe(zoneApi({ sending: [] }))
    expect(await cloudflareProvider.verifyCredentials(creds(), 'example.org')).toEqual({ ok: false, error: expect.stringContaining('hasn\'t onboarded example.org') })
    reply = probe(zoneApi({ sending: [{ tag: 's1', name: 'example.org', enabled: false }] }))
    expect(await cloudflareProvider.verifyCredentials(creds(), 'example.org')).toEqual({ ok: false, error: expect.stringContaining('hasn\'t turned on sending') })
  })

  it('asks for both fields before calling Cloudflare', async () => {
    expect(await cloudflareProvider.verifyCredentials({ apiToken: 't' })).toMatchObject({ ok: false })
    expect(seen).toHaveLength(0)
  })
})

describe('domain setup', () => {
  it('onboards a sending domain on its zone and returns the records and refs', async () => {
    const zones = zoneApi({ zones: ['example.org'], dns: { status: 'unconfigured', records: [{ type: 'TXT', name: 'cf-bounce._domainkey.mail.example.org', content: 'v=DKIM1; p=abc' }], errors: [] } })
    reply = (s) => {
      if (s.method === 'POST' && s.path === '/zones/zone-example.org/email/sending/subdomains') return { status: 200, body: ok({ tag: 's9', name: 'mail.example.org', enabled: false, dkim_selector: 'cf-bounce' }) }
      return zones(s) ?? { status: 404 }
    }
    const res = await cloudflareProvider.provisionDomain!(creds(), 'mail.example.org', 'send', urls)
    expect(res).toEqual({
      records: [{ role: 'send', type: 'TXT', name: 'cf-bounce._domainkey.mail.example.org', value: 'v=DKIM1; p=abc', status: 'pending' }],
      refs: { zoneId: 'zone-example.org', sendingDomainId: 's9', created: true },
      dkimSelector: 'cf-bounce'
    })
    expect(seen.map(s => `${s.method} ${s.path.split('?')[0]}`)).toEqual([
      'GET /zones', 'GET /zones',
      'GET /zones/zone-example.org/email/sending/subdomains',
      'POST /zones/zone-example.org/email/sending/subdomains',
      'GET /zones/zone-example.org/email/sending/subdomains/s9/dns/status'
    ])
    expect(JSON.parse(seen[3]!.body)).toEqual({ name: 'mail.example.org' })
  })

  it('reuses a domain already onboarded, and never deletes it', async () => {
    reply = s => zoneApi({ sending: [{ tag: 's1', name: 'example.org', enabled: true }] })(s) ?? { status: 404 }
    const res = await cloudflareProvider.provisionDomain!(creds(), 'example.org', 'send', urls)
    expect(res.refs).toEqual({ zoneId: 'zone-example.org', sendingDomainId: 's1', created: false })
    expect(seen.some(s => s.method === 'POST')).toBe(false)
    seen.length = 0
    await cloudflareProvider.deprovisionDomain!(creds(), 'example.org', res.refs!)
    expect(seen).toHaveLength(0)
  })

  it('keeps the refs of a domain it created even when the DNS status read fails, and deletes it later', async () => {
    const zones = zoneApi()
    reply = (s) => {
      if (s.method === 'POST') return { status: 200, body: ok({ tag: 's9', name: 'example.org', enabled: false }) }
      if (s.path.endsWith('/dns/status')) return { status: 502, body: err(10002, 'internal_server') }
      if (s.method === 'DELETE') return { status: 200, body: ok({}) }
      return zones(s) ?? { status: 404 }
    }
    const res = await cloudflareProvider.provisionDomain!(creds(), 'example.org', 'send', urls)
    expect(res).toMatchObject({ records: [], refs: { zoneId: 'zone-example.org', sendingDomainId: 's9', created: true } })
    seen.length = 0
    await cloudflareProvider.deprovisionDomain!(creds(), 'example.org', res.refs!)
    expect(seen.map(s => `${s.method} ${s.path}`)).toEqual(['DELETE /zones/zone-example.org/email/sending/subdomains/s9'])
  })

  it('a failed delete throws, so the kernel logs it; a domain already gone is fine', async () => {
    const refs = { zoneId: 'z1', sendingDomainId: 's1', created: true }
    reply = () => ({ status: 403, body: err(10000, 'forbidden') })
    await expect(cloudflareProvider.deprovisionDomain!(creds(), 'example.org', refs)).rejects.toThrow()
    reply = () => ({ status: 500, body: err(10002, 'internal_server') })
    await expect(cloudflareProvider.deprovisionDomain!(creds(), 'example.org', refs)).rejects.toThrow(/sending domain delete/)
    reply = () => ({ status: 404, body: err(10000, 'not_found') })
    await expect(cloudflareProvider.deprovisionDomain!(creds(), 'example.org', refs)).resolves.toBeUndefined()
  })

  it('a domain on no zone of the account fails with a clear reason', async () => {
    reply = s => zoneApi({ zones: [] })(s) ?? { status: 404 }
    await expect(cloudflareProvider.provisionDomain!(creds(), 'example.org', 'send', urls)).rejects.toThrow(/Cloudflare DNS/)
  })

  it('receiving is always set up by hand', async () => {
    await expect(cloudflareProvider.provisionDomain!(creds(), 'example.org', 'receive', urls)).rejects.toThrow('set up by hand')
    expect(seen).toHaveLength(0)
  })

  it('checkDomain reads the DNS status: ready verifies, misconfigured fails the records Cloudflare names', async () => {
    const refs = { zoneId: 'z1', sendingDomainId: 's1' }
    reply = () => ({ status: 200, body: ok({ status: 'ready', records: [{ type: 'MX', name: 'cf-bounce.example.org', content: 'route1.mx.cloudflare.net', priority: 10 }], errors: [] }) })
    expect(await cloudflareProvider.checkDomain!(creds(), 'example.org', 'send', refs)).toMatchObject({ status: 'verified', records: [{ type: 'MX', priority: 10, status: 'verified' }] })
    expect(seen[0]!.path).toBe('/zones/z1/email/sending/subdomains/s1/dns/status')

    reply = () => ({
      status: 200,
      body: ok({
        status: 'misconfigured',
        records: [{ type: 'TXT', name: 'cf-bounce.example.org', content: 'v=spf1' }, { type: 'TXT', name: '_dmarc.example.org', content: 'v=DMARC1' }],
        errors: [{ code: 'spf.multiple', multiple: [{ name: 'cf-bounce.example.org' }] }]
      })
    })
    const res = await cloudflareProvider.checkDomain!(creds(), 'example.org', 'send', refs)
    expect(res.status).toBe('failed')
    expect(res.error).toContain('spf.multiple')
    expect(res.records.map(r => [r.name, r.status])).toEqual([['cf-bounce.example.org', 'failed'], ['_dmarc.example.org', 'verified']])

    reply = () => ({ status: 404, body: err(10000, 'not_found') })
    expect(await cloudflareProvider.checkDomain!(creds(), 'example.org', 'send', refs)).toMatchObject({ status: 'failed', error: expect.stringContaining('removed') })
  })
})

describe('inspectDomain', () => {
  const opts = { events: [], receive: true }

  it('reads the sending domain, Email Routing and its catch-all, and changes nothing', async () => {
    const zones = zoneApi({ sending: [{ tag: 's1', name: 'example.org', enabled: true }] })
    reply = (s) => {
      if (s.path === '/zones/zone-example.org/email/routing') return { status: 200, body: ok({ enabled: true, status: 'ready', name: 'example.org' }) }
      if (s.path.endsWith('/rules/catch_all')) return { status: 200, body: ok({ enabled: true, matchers: [{ type: 'all' }], actions: [{ type: 'worker', value: ['nx-mail-inbound'] }] }) }
      return zones(s) ?? { status: 404 }
    }
    const res = await cloudflareProvider.inspectDomain!(creds(), 'example.org', urls, opts)
    expect(res.domain).toMatchObject({ exists: true })
    expect(res.domain!.records.filter(r => r.role === 'receive').map(r => [r.value, r.status])).toEqual([
      ['route1.mx.cloudflare.net', 'verified'], ['route2.mx.cloudflare.net', 'verified'], ['route3.mx.cloudflare.net', 'verified']
    ])
    expect(res.webhooks).toBeNull()
    expect(res.route).toEqual({ ok: true })
    expect(res.checks).toEqual([
      expect.objectContaining({ role: 'receive', key: 'apex', ok: true }),
      expect.objectContaining({ role: 'receive', key: 'routing-enabled', ok: true })
    ])
    expect(seen.every(s => s.method === 'GET')).toBe(true)
  })

  it('a catch-all that forwards elsewhere is a conflict; routing that isn\'t ready fails its check', async () => {
    const zones = zoneApi({ sending: [] })
    reply = (s) => {
      if (s.path === '/zones/zone-example.org/email/routing') return { status: 200, body: ok({ enabled: true, status: 'misconfigured' }) }
      if (s.path.endsWith('/rules/catch_all')) return { status: 200, body: ok({ enabled: true, matchers: [{ type: 'all' }], actions: [{ type: 'forward', value: ['me@gmail.test'] }] }) }
      return zones(s) ?? { status: 404 }
    }
    const res = await cloudflareProvider.inspectDomain!(creds(), 'example.org', urls, opts)
    expect(res.domain).toEqual({ exists: false, records: [] })
    expect(res.route).toEqual({ ok: false, conflict: 'Catch-all forwarding to me@gmail.test' })
    expect(res.checks).toContainEqual(expect.objectContaining({ key: 'routing-enabled', ok: false, detail: 'Status: misconfigured' }))
  })

  it('a catch-all sending to another Worker is a conflict, and the MX records wait while routing isn\'t ready', async () => {
    const zones = zoneApi({ sending: [{ tag: 's1', name: 'example.org', enabled: true }] })
    reply = (s) => {
      if (s.path === '/zones/zone-example.org/email/routing') return { status: 200, body: ok({ enabled: true, status: 'unconfigured' }) }
      if (s.path.endsWith('/rules/catch_all')) return { status: 200, body: ok({ enabled: true, matchers: [{ type: 'all' }], actions: [{ type: 'worker', value: ['spam-filter'] }] }) }
      return zones(s) ?? { status: 404 }
    }
    const res = await cloudflareProvider.inspectDomain!(creds(), 'example.org', urls, opts)
    expect(res.route).toEqual({ ok: false, conflict: 'Catch-all sending to the Worker spam-filter' })
    expect(res.domain!.records.filter(r => r.role === 'receive').every(r => r.status === 'pending')).toBe(true)
  })

  it('a subdomain can\'t receive: the catch-all exists only on the zone\'s own domain', async () => {
    reply = (s) => {
      if (s.path.endsWith('/email/routing')) return { status: 200, body: ok({ enabled: true, status: 'ready' }) }
      return zoneApi({ sending: [] })(s) ?? { status: 404 }
    }
    const res = await cloudflareProvider.inspectDomain!(creds(), 'mail.example.org', urls, opts)
    expect(res.checks).toContainEqual(expect.objectContaining({ key: 'apex', ok: false, detail: expect.stringContaining('example.org') }))
    expect(res.route).toEqual({ ok: false })
    expect(seen.some(s => s.path.includes('catch_all'))).toBe(false)
  })

  it('a token that can\'t read zones reads nothing', async () => {
    reply = () => ({ status: 403, body: err(10000, 'forbidden') })
    expect(await cloudflareProvider.inspectDomain!(creds(), 'example.org', urls, opts)).toEqual({ domain: null, webhooks: null, route: null, checks: [] })
  })
})

describe('suppression release', () => {
  it('deletes the address\'s bounce entries for this domain or the account, and leaves the rest', async () => {
    reply = (s) => {
      if (s.method === 'GET') {
        return {
          status: 200,
          body: ok([
            { id: 'a', email: 'person@example.com', reason: 'hard_bounce', read_only: false, scope: { type: 'account' } },
            { id: 'b', email: 'person@example.com', reason: 'soft_bounce', read_only: false, scope: { type: 'sending_domain', value: 'example.org' } },
            { id: 'c', email: 'person@example.com', reason: 'hard_bounce', read_only: false, scope: { type: 'sending_domain', value: 'other.org' } },
            { id: 'd', email: 'person@example.com', reason: 'complaint', read_only: false, scope: { type: 'account' } },
            { id: 'e', email: 'person@example.com', reason: 'hard_bounce', read_only: true, scope: { type: 'account' } },
            { id: 'f', email: 'person@example.com', reason: 'manual', read_only: false, scope: { type: 'account' } }
          ])
        }
      }
      return { status: 200, body: ok({ id: 'x' }) }
    }
    await cloudflareProvider.providerSuppression.release!(creds(), 'example.org', 'person@example.com', 'bounce')
    expect(seen[0]!.path).toBe('/accounts/acct1/email/sending/suppressions?email=person%40example.com&per_page=100')
    expect(seen.filter(s => s.method === 'DELETE').map(s => s.path)).toEqual([
      '/accounts/acct1/email/sending/suppressions/a',
      '/accounts/acct1/email/sending/suppressions/b'
    ])
  })

  it('Cloudflare keeps no unsubscribe list, so releasing one calls nothing', async () => {
    await cloudflareProvider.providerSuppression.release!(creds(), 'example.org', 'person@example.com', 'unsubscribe')
    expect(seen).toHaveLength(0)
  })

  it('mirrors when the token can read the list, else leaves it in charge', () => {
    expect(cloudflareProvider.providerSuppression.mode({ suppressionLists: true })).toBe('mirrored')
    expect(cloudflareProvider.providerSuppression.mode({})).toBe('unmanaged')
  })
})

describe('inbound', () => {
  const raw = Buffer.from([
    'From: Sender <sender@example.net>',
    'To: contact@example.org',
    'Subject: Question',
    'Message-ID: <m1@example.net>',
    'Content-Type: text/plain; charset=utf-8',
    '',
    'Hello there'
  ].join('\r\n'))

  function req(extra: Partial<WebhookRequest> = {}): WebhookRequest {
    return {
      kind: 'inbound',
      variant: 'mime',
      headers: { 'Content-Type': 'message/rfc822', 'X-Envelope-From': 'bounce@example.net', 'X-Envelope-To': 'Contact@Example.org' },
      rawBody: raw,
      account,
      ...extra
    }
  }

  it('parses the raw message with the envelope from the Worker\'s headers, leaving DKIM to the kernel', async () => {
    const res = await cloudflareProvider.handleWebhook(creds(), req())
    if (res.type !== 'inbound') throw new Error(`expected inbound, got ${res.type}`)
    expect(res.mail).toMatchObject({
      envelopeTo: ['contact@example.org'],
      envelopeFrom: 'bounce@example.net',
      messageId: '<m1@example.net>',
      from: { address: 'sender@example.net', name: 'Sender' },
      subject: 'Question'
    })
    expect(res.mail.text?.trim()).toBe('Hello there')
    expect(res.mail.authentication.source).not.toBe('provider')
  })

  it('rejects an empty body and anything posted to the events URL', async () => {
    expect(await cloudflareProvider.handleWebhook(creds(), req({ rawBody: Buffer.alloc(0) }))).toMatchObject({ type: 'rejected' })
    expect(await cloudflareProvider.handleWebhook(creds(), req({ kind: 'events' }))).toMatchObject({ type: 'rejected' })
  })
})

describe('the inbound Worker', () => {
  type Handler = { email: (message: unknown, env: unknown) => Promise<void> }
  let worker: Handler

  beforeAll(async () => {
    worker = (await import(`data:text/javascript,${encodeURIComponent(CLOUDFLARE_INBOUND_WORKER)}`) as { default: Handler }).default
  })

  function emailMessage() {
    const state = { rejected: null as string | null }
    return {
      state,
      message: {
        from: 'bounce@example.net',
        to: 'contact@example.org',
        raw: new Blob(['Subject: Hi\r\n\r\nBody']).stream(),
        setReject: (reason: string) => {
          state.rejected = reason
        }
      }
    }
  }

  it('posts the raw message and the envelope to INBOUND_URL', async () => {
    reply = () => ({ status: 200, body: { status: 'handled' } })
    const { message, state } = emailMessage()
    await worker.email(message, { INBOUND_URL: `${endpoint}/api/mail/webhooks/a/t/inbound/mime` })
    expect(state.rejected).toBeNull()
    expect(seen[0]).toMatchObject({ method: 'POST', path: '/api/mail/webhooks/a/t/inbound/mime', body: 'Subject: Hi\r\n\r\nBody' })
    expect(seen[0]!.headers).toMatchObject({ 'content-type': 'message/rfc822', 'x-envelope-from': 'bounce@example.net', 'x-envelope-to': 'contact@example.org' })
  })

  it('rejects the message when the app refuses it, and throws so the sender retries when the app fails', async () => {
    reply = () => ({ status: 401, body: { error: 'The Worker must post the raw message' } })
    const refused = emailMessage()
    await worker.email(refused.message, { INBOUND_URL: endpoint })
    expect(refused.state.rejected).toBeTruthy()

    // A rotated or mistyped INBOUND_URL answers 404: the sender keeps the mail and retries.
    reply = () => ({ status: 404, body: { error: 'Not found' } })
    const stale = emailMessage()
    await expect(worker.email(stale.message, { INBOUND_URL: endpoint })).rejects.toThrow('404')
    expect(stale.state.rejected).toBeNull()

    reply = () => ({ status: 503, body: { error: 'retry' } })
    const failed = emailMessage()
    await expect(worker.email(failed.message, { INBOUND_URL: endpoint })).rejects.toThrow('503')
    expect(failed.state.rejected).toBeNull()
  })
})
