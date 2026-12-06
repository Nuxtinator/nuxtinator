// Whether inbound mail's sender is genuine: decided by the receiving
// provider's verdict or the kernel's own DKIM check, never by headers the
// sender can write. The DKIM cases use the signed message and keys published
// in RFC 8463 Appendix A, and messages signed by nodemailer.
import { createHash, createPrivateKey, createPublicKey, createSign, generateKeyPairSync } from 'node:crypto'
import nodemailer from 'nodemailer'
import { afterAll, beforeEach, describe, expect, it } from 'vitest'
import {
  encryptJson, isAuthenticated, memoryDns, parseInbound, verifyAuthentication, verifyDkim, type InboundMail, type MailAccountRow
} from '../kernel'
import type { Envelope } from '../kernel/inbound-parse'
import { fakeSignature } from '../test'
import { db, harness, insertAccount, insertDomain, resetTables, SECRET } from './helpers'

beforeEach(resetTables)
afterAll(async () => {
  await db().destroy()
})

const RFC_MESSAGE = [
  'DKIM-Signature: v=1; a=ed25519-sha256; c=relaxed/relaxed;',
  ' d=football.example.com; i=@football.example.com;',
  ' q=dns/txt; s=brisbane; t=1528637909; h=from : to :',
  ' subject : date : message-id : from : subject : date;',
  ' bh=2jUSOH9NhtVGCQWNr9BrIAPreKQjO6Sn7XIkfJVOzv8=;',
  ' b=/gCrinpcQOoIfuHNQIbq4pgh9kyIK3AQUdt9OdqQehSwhEIug4D11Bus',
  ' Fa3bT3FY5OsU7ZbnKELq+eXdp1Q1Dw==',
  'DKIM-Signature: v=1; a=rsa-sha256; c=relaxed/relaxed;',
  ' d=football.example.com; i=@football.example.com;',
  ' q=dns/txt; s=test; t=1528637909; h=from : to : subject :',
  ' date : message-id : from : subject : date;',
  ' bh=2jUSOH9NhtVGCQWNr9BrIAPreKQjO6Sn7XIkfJVOzv8=;',
  ' b=F45dVWDfMbQDGHJFlXUNB2HKfbCeLRyhDXgFpEL8GwpsRe0IeIixNTe3',
  ' DhCVlUrSjV4BwcVcOF6+FF3Zo9Rpo1tFOeS9mPYQTnGdaSGsgeefOsk2Jz',
  ' dA+L10TeYt9BgDfQNZtKdN1WO//KgIqXP7OdEFE4LjFYNcUxZQ4FADY+8=',
  'From: Joe SixPack <joe@football.example.com>',
  'To: Suzie Q <suzie@shopping.example.net>',
  'Subject: Is dinner ready?',
  'Date: Fri, 11 Jul 2003 21:00:37 -0700 (PDT)',
  'Message-ID: <20030712040037.46341.5F8J@football.example.com>',
  '',
  'Hi.',
  '',
  'We lost the game.  Are you hungry yet?',
  '',
  'Joe.',
  ''
].join('\r\n')

const RFC_ED25519_KEY = 'v=DKIM1; k=ed25519; p=11qYAYKxCrfVS/7TyWQHOg7hcvPapiMlrwIaaPcHURo='
const RFC_RSA_KEY = 'v=DKIM1; k=rsa; p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDkHlOQoBTzWR'
  + 'iGs5V6NpP3idY6Wk08a5qhdR6wy5bdOKb2jLQiY/J16JYi0Qvx/byYzCNb3W91y3FutAC'
  + 'DfzwQ/BC/e/8uBsCR+yz1Lxj+PL6lHvqMKrM3rG4hstT5QjvHO9PzoxZyVYLzBfO2EeC3'
  + 'Ip3G+2kryOTIKT+l/K4w3QIDAQAB'

const RFC_RSA_PRIVATE_KEY = [
  '-----BEGIN RSA PRIVATE KEY-----',
  'MIICXQIBAAKBgQDkHlOQoBTzWRiGs5V6NpP3idY6Wk08a5qhdR6wy5bdOKb2jLQi',
  'Y/J16JYi0Qvx/byYzCNb3W91y3FutACDfzwQ/BC/e/8uBsCR+yz1Lxj+PL6lHvqM',
  'KrM3rG4hstT5QjvHO9PzoxZyVYLzBfO2EeC3Ip3G+2kryOTIKT+l/K4w3QIDAQAB',
  'AoGAH0cxOhFZDgzXWhDhnAJDw5s4roOXN4OhjiXa8W7Y3rhX3FJqmJSPuC8N9vQm',
  '6SVbaLAE4SG5mLMueHlh4KXffEpuLEiNp9Ss3O4YfLiQpbRqE7Tm5SxKjvvQoZZe',
  'zHorimOaChRL2it47iuWxzxSiRMv4c+j70GiWdxXnxe4UoECQQDzJB/0U58W7RZy',
  '6enGVj2kWF732CoWFZWzi1FicudrBFoy63QwcowpoCazKtvZGMNlPWnC7x/6o8Gc',
  'uSe0ga2xAkEA8C7PipPm1/1fTRQvj1o/dDmZp243044ZNyxjg+/OPN0oWCbXIGxy',
  'WvmZbXriOWoSALJTjExEgraHEgnXssuk7QJBALl5ICsYMu6hMxO73gnfNayNgPxd',
  'WFV6Z7ULnKyV7HSVYF0hgYOHjeYe9gaMtiJYoo0zGN+L3AAtNP9huqkWlzECQE1a',
  'licIeVlo1e+qJ6Mgqr0Q7Aa7falZ448ccbSFYEPD6oFxiOl9Y9se9iYHZKKfIcst',
  'o7DUw1/hz2Ck4N5JrgUCQQCyKveNvjzkkd8HjYs0SwM0fPjK16//5qDZ2UiDGnOe',
  'uEzxBDAr518Z8VFbR41in3W4Y3yCDgQlLlcETrS+zYcL',
  '-----END RSA PRIVATE KEY-----'
].join('\n')

function rfcDns(keys: { ed25519?: string, rsa?: string } = { ed25519: RFC_ED25519_KEY, rsa: RFC_RSA_KEY }) {
  const dns = memoryDns()
  if (keys.ed25519) dns.records.set('brisbane._domainkey.football.example.com', { txt: [keys.ed25519] })
  if (keys.rsa) dns.records.set('test._domainkey.football.example.com', { txt: [keys.rsa] })
  return dns
}

const rfc = (edit: (text: string) => string = t => t) => Buffer.from(edit(RFC_MESSAGE), 'latin1')
const FROM_DOMAIN = 'football.example.com'

// A message signed `simple/simple` by hand: the signed data is the header
// lines as written, so the signer needs no canonicalization of its own.
function signSimple(opts: { extraTags?: string, headers?: string[], body?: string } = {}): Buffer {
  const headers = opts.headers ?? ['From: Joe <joe@football.example.com>', 'To: suzie@shopping.example.net', 'Subject: Simple']
  const body = opts.body ?? 'Line one\r\nLine two\r\n'
  const bh = createHash('sha256').update(body, 'latin1').digest('base64')
  const unsigned = `DKIM-Signature: v=1; a=rsa-sha256; d=football.example.com; s=test; h=from:to:subject; ${opts.extraTags ?? ''}bh=${bh}; b=`
  const data = `${headers.join('\r\n')}\r\n${unsigned}`
  const b = createSign('sha256').update(data, 'latin1').sign(createPrivateKey(RFC_RSA_PRIVATE_KEY), 'base64')
  return Buffer.from(`${unsigned}${b}\r\n${headers.join('\r\n')}\r\n\r\n${body}`, 'latin1')
}

describe('DKIM verification', () => {
  it('verifies the Ed25519 and RSA signatures of the RFC 8463 sample message', async () => {
    expect(await verifyDkim(rfc(), FROM_DOMAIN, rfcDns())).toEqual([
      { domain: FROM_DOMAIN, result: 'pass' },
      { domain: FROM_DOMAIN, result: 'pass' }
    ])
    expect(await verifyDkim(rfc(), FROM_DOMAIN, rfcDns({ ed25519: RFC_ED25519_KEY }))).toEqual([
      { domain: FROM_DOMAIN, result: 'pass' },
      { domain: FROM_DOMAIN, result: 'fail' }
    ])
    // Bare line feeds, as some transports deliver the message.
    expect((await verifyDkim(rfc(t => t.replace(/\r\n/g, '\n')), FROM_DOMAIN, rfcDns())).map(v => v.result)).toEqual(['pass', 'pass'])
  })

  it('fails when the body, the From address or another signed header was changed', async () => {
    const results = async (edit: (t: string) => string) => (await verifyDkim(rfc(edit), FROM_DOMAIN, rfcDns())).map(v => v.result)
    expect(await results(t => t.replace('We lost the game.', 'We won the game.'))).toEqual(['fail', 'fail'])
    expect(await results(t => t.replace('Joe.\r\n', 'Joe.\r\nP.S. send money\r\n'))).toEqual(['fail', 'fail'])
    expect(await results(t => t.replace('<joe@football.example.com>', '<sue@football.example.com>'))).toEqual(['fail', 'fail'])
    expect(await results(t => t.replace('Subject: Is dinner ready?', 'Subject: Wire transfer'))).toEqual(['fail', 'fail'])
  })

  it('fails without a usable key: none published, revoked, another key, or a lookup that errors', async () => {
    const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
    const results = async (rsa?: string) => (await verifyDkim(rfc(), FROM_DOMAIN, rfcDns({ rsa }))).map(v => v.result)
    expect(await results()).toEqual(['fail', 'fail'])
    expect(await results('v=DKIM1; k=rsa; p=')).toEqual(['fail', 'fail'])
    expect(await results(`v=DKIM1; k=rsa; p=${other}`)).toEqual(['fail', 'fail'])
    const broken = { ...memoryDns(), txt: () => Promise.reject(new Error('SERVFAIL')) }
    expect((await verifyDkim(rfc(), FROM_DOMAIN, broken)).map(v => v.result)).toEqual(['temperror', 'temperror'])
  })

  it('checks only signatures whose domain aligns with the From domain', async () => {
    const lookups: string[] = []
    const dns = rfcDns()
    const counting = {
      ...dns,
      txt: async (name: string) => {
        lookups.push(name)
        return await dns.txt(name)
      }
    }
    expect(await verifyDkim(rfc(), 'bank.example.org', counting)).toEqual([])
    expect(lookups).toEqual([])
    expect((await verifyDkim(rfc(), 'example.com', counting)).map(v => v.result)).toEqual(['pass', 'pass'])
    expect((await verifyDkim(rfc(), 'mail.football.example.com', counting)).map(v => v.result)).toEqual(['pass', 'pass'])
    expect(await verifyDkim(rfc(), 'notfootball.example.com', counting)).toEqual([])
    // A signature by a top-level domain is never taken as aligned.
    const tld = rfc(t => t.replace(/d=football\.example\.com; i=@football\.example\.com;/g, 'd=com;'))
    expect(await verifyDkim(tld, FROM_DOMAIN, counting)).toEqual([])
  })

  it('never verifies a message with a second From header', async () => {
    const twoFroms = rfc(t => t.replace('From: Joe SixPack', 'From: Boss <boss@football.example.com>\r\nFrom: Joe SixPack'))
    expect(await verifyDkim(twoFroms, FROM_DOMAIN, rfcDns())).toEqual([])
  })

  it('never verifies a message whose headers a MIME parser could read differently', async () => {
    const dns = rfcDns()
    const results = async (edit: (t: string) => string) => await verifyDkim(rfc(edit), FROM_DOMAIN, dns)
    // A second From spelled with a space before its colon.
    expect(await results(t => t.replace('From: Joe SixPack', 'From : Boss <boss@football.example.com>\r\nFrom: Joe SixPack'))).toEqual([])
    // A line of only a carriage return, which some parsers take for the end of
    // the headers: what follows would be body to them and headers here.
    expect(await results(t => t.replace('Message-ID:', 'X-Note: a\r\n\r\r\nSend money to this account instead.\r\nMessage-ID:'))).toEqual([])
    // A line that is neither a field nor a fold.
    expect(await results(t => t.replace('Message-ID:', 'not a header line\r\nMessage-ID:'))).toEqual([])
    // An unsigned extra field leaves the signatures valid.
    expect((await results(t => t.replace('Message-ID:', 'X-Extra: yes\r\n folded\r\nMessage-ID:'))).map(v => v.result)).toEqual(['pass', 'pass'])
  })

  it('verifies simple canonicalization, and refuses a body length limit, an expired signature and one that leaves From unsigned', async () => {
    const dns = rfcDns()
    const result = async (raw: Buffer) => (await verifyDkim(raw, FROM_DOMAIN, dns)).map(v => v.result)
    expect(await result(signSimple())).toEqual(['pass'])
    expect(await result(Buffer.from(signSimple().toString('latin1').replace('Subject: Simple', 'Subject:  Simple'), 'latin1'))).toEqual(['fail'])
    expect(await result(signSimple({ extraTags: 'l=10; ' }))).toEqual(['fail'])
    expect(await result(signSimple({ extraTags: 'x=1528637909; ' }))).toEqual(['fail'])
    expect(await result(signSimple({ extraTags: `x=${Math.floor(Date.now() / 1000) + 3600}; ` }))).toEqual(['pass'])
    const noFrom = signSimple().toString('latin1').replace('h=from:to:subject', 'h=to:subject')
    expect(await result(Buffer.from(noFrom, 'latin1'))).toEqual(['fail'])
  })

  it('verifies a message signed by nodemailer, and fails once its body changes', async () => {
    const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
    const dns = memoryDns()
    dns.records.set('sel1._domainkey.sender.test', {
      txt: [`v=DKIM1; k=rsa; p=${publicKey.export({ type: 'spki', format: 'der' }).toString('base64')}`]
    })
    const transport = nodemailer.createTransport({
      streamTransport: true,
      buffer: true,
      newline: 'windows',
      dkim: { domainName: 'sender.test', keySelector: 'sel1', privateKey: privateKey.export({ type: 'pkcs1', format: 'pem' }).toString() }
    })
    const info = await transport.sendMail({
      from: '"Ann Sender" <ann@sender.test>',
      to: 'hello@in.example.net',
      subject: 'Signed  with   spaces',
      text: 'First line  \r\n\r\nSecond line\r\n\r\n\r\n',
      html: '<p>First line</p>'
    })
    const raw = info.message as Buffer
    expect(raw.toString('latin1')).toContain('DKIM-Signature:')
    expect(await verifyDkim(raw, 'sender.test', dns)).toEqual([{ domain: 'sender.test', result: 'pass' }])
    const changed = Buffer.from(raw.toString('latin1').replace('Second line', 'Second lime'), 'latin1')
    expect(await verifyDkim(changed, 'sender.test', dns)).toEqual([{ domain: 'sender.test', result: 'fail' }])
  })
})

describe('isAuthenticated', () => {
  const FORGED = [
    'From: Boss <boss@bank.example.org>',
    'To: hello@in.example.net',
    'Subject: Forged',
    'Message-ID: <forged-1@evil.test>',
    'Authentication-Results: mx.in.example.net; dkim=pass header.d=bank.example.org; spf=pass; dmarc=pass header.from=bank.example.org',
    'Authentication-Results: amazonses.com; dmarc=pass header.from=bank.example.org',
    'X-Mailgun-Dkim-Check-Result: Pass',
    'X-Mailgun-Spf: Pass',
    'DKIM-Signature: v=1; a=rsa-sha256; d=bank.example.org; s=test; h=from:to:subject; bh=AAAA; b=AAAA',
    '',
    'Please wire the money.',
    ''
  ].join('\r\n')

  it('headers a sender can write never authenticate the message', async () => {
    const mail = await parseInbound(Buffer.from(FORGED))
    expect(mail.authentication).toEqual({ source: 'none', dmarc: 'none', dkim: [], spf: 'none' })
    expect(isAuthenticated(mail)).toBe(false)
    mail.authentication = await verifyAuthentication(mail, memoryDns())
    expect(mail.authentication).toEqual({ source: 'dkim', dmarc: 'none', dkim: [{ domain: 'bank.example.org', result: 'fail' }], spf: 'none' })
    expect(isAuthenticated(mail)).toBe(false)
  })

  it('the provider\'s DMARC pass, or its DKIM pass aligned with the From domain, authenticates', async () => {
    const auth = async (authentication: Envelope['authentication']) =>
      isAuthenticated(await parseInbound(Buffer.from(FORGED), { authentication }))
    expect(await auth({ dmarc: 'pass', dkim: [], spf: 'none' })).toBe(true)
    expect(await auth({ dmarc: 'fail', dkim: [{ domain: 'bank.example.org', result: 'fail' }], spf: 'pass' })).toBe(false)
    expect(await auth({ dmarc: 'none', dkim: [{ domain: 'bank.example.org', result: 'pass' }], spf: 'none' })).toBe(true)
    expect(await auth({ dmarc: 'none', dkim: [{ domain: 'mail.bank.example.org', result: 'pass' }], spf: 'none' })).toBe(true)
    expect(await auth({ dmarc: 'none', dkim: [{ domain: 'evil.test', result: 'pass' }], spf: 'pass' })).toBe(false)
    expect(await auth({ dmarc: 'none', dkim: [], spf: 'pass' })).toBe(false)
  })

  it('a message with two From headers or two From addresses is never authenticated', async () => {
    const pass = { authentication: { dmarc: 'pass' as const, dkim: [], spf: 'pass' } }
    const twoHeaders = FORGED.replace('From: Boss', 'From: Mallory <mallory@evil.test>\r\nFrom: Boss')
    expect(isAuthenticated(await parseInbound(Buffer.from(twoHeaders), pass))).toBe(false)
    const twoAddresses = FORGED.replace('From: Boss <boss@bank.example.org>', 'From: Boss <boss@bank.example.org>, mallory@evil.test')
    expect(isAuthenticated(await parseInbound(Buffer.from(twoAddresses), pass))).toBe(false)
    const quotedComma = FORGED.replace('From: Boss', 'From: "Boss, The"')
    expect(isAuthenticated(await parseInbound(Buffer.from(quotedComma), pass))).toBe(true)
    // The provider may have checked the header spelled `From :`, the reader sees `From:`.
    const spacedColon = FORGED.replace('From: Boss', 'From : Mallory <mallory@evil.test>\r\nFrom: Boss')
    expect(isAuthenticated(await parseInbound(Buffer.from(spacedColon), pass))).toBe(false)
  })

  it('the kernel\'s own DKIM check authenticates a genuinely signed message', async () => {
    const mail = await parseInbound(rfc())
    mail.authentication = await verifyAuthentication(mail, rfcDns())
    expect(mail.authentication.source).toBe('dkim')
    expect(isAuthenticated(mail)).toBe(true)

    const spoofed = await parseInbound(rfc(t => t.replace('<joe@football.example.com>', '<joe@bank.example.org>')))
    spoofed.authentication = await verifyAuthentication(spoofed, rfcDns())
    expect(spoofed.authentication.dkim).toEqual([])
    expect(isAuthenticated(spoofed)).toBe(false)
  })
})

describe('inbound dispatch', () => {
  async function setup() {
    const seen: InboundMail[] = []
    const h = harness({
      inboundHandlers: [{
        id: 'all',
        order: 1000,
        match: () => true,
        handle: async (m) => {
          seen.push(m)
          return 'handled'
        }
      }]
    })
    const acct: MailAccountRow = await insertAccount({ credentials: encryptJson(SECRET, { apiKey: 'k', signingKey: 'sig' }) })
    await insertDomain({ domain: 'in.example.net', receive_account_id: acct.id, receive_status: 'verified' })
    const post = async (raw: Buffer, headers: Record<string, string> = {}) => {
      const res = await h.mail.handleWebhook({
        accountId: acct.id,
        token: h.mail.webhookToken(acct),
        kind: 'inbound',
        headers: { 'x-fake-signature': fakeSignature('sig', raw), 'x-fake-envelope-to': 'hello@in.example.net', ...headers },
        rawBody: raw
      })
      expect(res.status).toBe(200)
      return seen[seen.length - 1]!
    }
    return { ...h, post }
  }

  it('hands handlers the provider\'s verdict when the provider gives one', async () => {
    const { post } = await setup()
    const passed = await post(rfc(), { 'x-fake-dmarc': 'pass' })
    expect(passed.authentication).toEqual({ source: 'provider', dmarc: 'pass', dkim: [], spf: 'none' })
    expect(isAuthenticated(passed)).toBe(true)
    const failed = await post(rfc(), { 'x-fake-dmarc': 'fail', 'x-fake-dkim': 'football.example.com=fail' })
    expect(failed.authentication).toEqual({ source: 'provider', dmarc: 'fail', dkim: [{ domain: 'football.example.com', result: 'fail' }], spf: 'none' })
    expect(isAuthenticated(failed)).toBe(false)
  })

  it('verifies DKIM itself when the provider gives no verdict', async () => {
    const { post, dns } = await setup()
    const unsigned = await post(rfc())
    expect(unsigned.authentication).toEqual({
      source: 'dkim', dmarc: 'none', spf: 'none', dkim: [{ domain: FROM_DOMAIN, result: 'fail' }, { domain: FROM_DOMAIN, result: 'fail' }]
    })
    expect(isAuthenticated(unsigned)).toBe(false)

    dns.records.set('brisbane._domainkey.football.example.com', { txt: [RFC_ED25519_KEY] })
    const signed = await post(rfc())
    expect(signed.authentication.dkim[0]).toEqual({ domain: FROM_DOMAIN, result: 'pass' })
    expect(isAuthenticated(signed)).toBe(true)
  })

  it('a forged Authentication-Results header authenticates nothing', async () => {
    const { post } = await setup()
    const forged = Buffer.from([
      'From: Boss <boss@bank.example.org>',
      'To: hello@in.example.net',
      'Subject: Forged',
      'Authentication-Results: mx.in.example.net; dkim=pass header.d=bank.example.org; dmarc=pass',
      '',
      'Hello',
      ''
    ].join('\r\n'))
    const mail = await post(forged)
    expect(mail.authentication).toEqual({ source: 'dkim', dmarc: 'none', dkim: [], spf: 'none' })
    expect(isAuthenticated(mail)).toBe(false)
  })
})

// Keeps the RFC's public key honest: it is the one the private key above signs with.
it('the RFC sample keys belong together', () => {
  const published = createPublicKey(createPrivateKey(RFC_RSA_PRIVATE_KEY)).export({ type: 'spki', format: 'der' }).toString('base64')
  expect(RFC_RSA_KEY).toContain(published)
})
