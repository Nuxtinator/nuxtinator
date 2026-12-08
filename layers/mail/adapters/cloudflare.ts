// Cloudflare Email Service over its REST API (no SDK). Sending posts the
// kernel's own MIME to send_raw, so the Message-Id and every header go out
// unchanged; a domain is onboarded on its Cloudflare zone, which adds the DNS
// records itself. Email Service posts no event webhooks, so the kernel hears
// of no bounces or complaints; Cloudflare's own suppression list stops
// repeats. Inbound arrives from an Email Routing Worker that posts each raw
// message to the /inbound/mime URL.
import { parseInbound } from '../kernel/inbound-parse'
import { buildMime } from '../kernel/mime'
import {
  ProviderPermissionError, type Capabilities, type CheckResult, type Credentials, type DnsRecord, type DomainInspection,
  type MailProvider, type ManualStep, type ProviderList, type ProviderSendResult
} from '../kernel/types'
import { lowerHeaders, request, type HttpResult } from './http'

const API = 'https://api.cloudflare.com/client/v4'
const INBOUND_MX = /^route[1-3]\.mx\.cloudflare\.net$/
export const CLOUDFLARE_WORKER_NAME = 'nx-mail-inbound'

// Posts each message Email Routing hands the Worker to the app. The app's
// refusal of the message itself (400, 401, 413) rejects it for good; any other
// failure, a stale INBOUND_URL's 404 included, throws, so the sending server
// gets a temporary error and tries again later.
export const CLOUDFLARE_INBOUND_WORKER = `export default {
  async email(message, env) {
    const res = await fetch(env.INBOUND_URL, {
      method: 'POST',
      headers: { 'content-type': 'message/rfc822', 'x-envelope-from': message.from, 'x-envelope-to': message.to },
      body: await new Response(message.raw).arrayBuffer()
    })
    if (res.status === 400 || res.status === 401 || res.status === 413) {
      message.setReject('Not accepted for delivery')
      return
    }
    if (!res.ok) throw new Error('Inbound URL responded ' + res.status)
  }
}
`

let apiBase = API

// Tests only: points the adapter at a local server. null restores the real API.
export function __setCloudflareApi(url: string | null): void {
  apiBase = url ?? API
}

interface CfError { code: number, message: string }
interface CfBody { success?: boolean, errors?: CfError[], result?: unknown }

async function call(creds: Credentials, method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<HttpResult & { cf: CfBody }> {
  const res = await request(`${apiBase}${path}`, {
    method,
    headers: {
      Authorization: `Bearer ${creds.apiToken ?? ''}`,
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {})
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
    signal
  })
  return { ...res, cf: res.json() as CfBody }
}

function account(creds: Credentials): string {
  return `/accounts/${encodeURIComponent(creds.accountId ?? '')}`
}

function refused(res: HttpResult) {
  return res.status === 401 || res.status === 403
}

function errorCodes(res: { cf: CfBody }): number[] {
  return (res.cf.errors ?? []).map(e => Number(e.code))
}

function describe(res: HttpResult & { cf: CfBody }): string {
  const errors = (res.cf.errors ?? []).map(e => `${e.code} ${e.message}`).join('; ')
  return `Cloudflare responded ${res.status}${errors ? `: ${errors}` : res.text ? `: ${res.text.slice(0, 300)}` : ''}`
}

function fail(res: HttpResult & { cf: CfBody }, what: string): Error {
  return new Error(`Cloudflare ${what}: ${describe(res)}`)
}

// Refusals that say the token itself is wrong, rather than the message or the domain.
const TOKEN_ERRORS = new Set([10101, 10102, 10103])
// Refusals for the account as a whole: no Email Sending, sending turned off or paused.
const ACCOUNT_ERRORS: Record<number, string> = {
  10105: 'This Cloudflare account has no Email Sending (it needs a Workers Paid plan)',
  10203: 'Email Sending is turned off for this Cloudflare account or zone',
  10207: 'Cloudflare has paused sending for this account',
  10208: 'This Cloudflare plan sends only to verified destination addresses'
}

interface Zone { id: string, name: string }

// The account's zone holding `domain`: the domain itself, else its nearest parent.
async function findZone(creds: Credentials, domain: string): Promise<Zone | null | 'refused'> {
  const labels = domain.split('.')
  for (let i = 0; i < labels.length - 1; i++) {
    const name = labels.slice(i).join('.')
    const res = await call(creds, 'GET', `/zones?name=${encodeURIComponent(name)}&account.id=${encodeURIComponent(creds.accountId ?? '')}`)
    if (refused(res)) return 'refused'
    if (!res.ok) throw fail(res, 'zone lookup')
    const zone = (Array.isArray(res.cf.result) ? res.cf.result as { id?: string, name?: string }[] : []).find(z => z.name === name)
    if (zone?.id) return { id: zone.id, name }
  }
  return null
}

async function requireZone(creds: Credentials, domain: string): Promise<Zone> {
  const zone = await findZone(creds, domain)
  if (zone === 'refused') throw new ProviderPermissionError('domains', 'The token can\'t read zones (it needs Zone: Read)')
  if (!zone) throw new Error(`Cloudflare shows no zone for ${domain}: Email Service sends only from domains on Cloudflare DNS in this account, and the token needs Zone: Read to see it`)
  return zone
}

interface SendingDomain { tag: string, name: string, enabled: boolean, dkim_selector?: string }

async function findSendingDomain(creds: Credentials, zone: Zone, domain: string): Promise<SendingDomain | null | 'refused'> {
  const res = await call(creds, 'GET', `/zones/${zone.id}/email/sending/subdomains`)
  if (refused(res)) return 'refused'
  if (!res.ok) throw fail(res, 'sending domain lookup')
  const list = Array.isArray(res.cf.result) ? res.cf.result as SendingDomain[] : []
  return list.find(d => d.name?.toLowerCase() === domain) ?? null
}

interface DnsStatus {
  status?: 'ready' | 'unconfigured' | 'unlocked' | 'misconfigured'
  records?: { type?: string, name?: string, content?: string, priority?: number }[]
  errors?: { code?: string, missing?: { name?: string }, existing?: { name?: string }, multiple?: { name?: string }[] }[]
}

// The sending records with Cloudflare's verdict: all verified when the domain
// is ready, else the records an error names are pending (or failed, when
// misconfigured) and the rest verified.
function mapDnsStatus(body: DnsStatus): DnsRecord[] {
  const named = new Set<string>()
  for (const e of body.errors ?? []) {
    for (const r of [e.missing, e.existing, ...(e.multiple ?? [])]) if (r?.name) named.add(r.name.toLowerCase())
  }
  const waiting: DnsRecord['status'] = body.status === 'misconfigured' ? 'failed' : 'pending'
  return (body.records ?? []).map(r => ({
    role: 'send' as const,
    type: String(r.type || 'TXT').toUpperCase() as DnsRecord['type'],
    name: String(r.name || ''),
    value: String(r.content || ''),
    ...(r.priority !== undefined ? { priority: Number(r.priority) } : {}),
    status: body.status === 'ready' ? 'verified' as const : body.status !== 'unconfigured' && !named.has(String(r.name || '').toLowerCase()) ? 'verified' as const : waiting
  }))
}

function statusProblems(body: DnsStatus): string | undefined {
  const codes = (body.errors ?? []).map(e => e.code).filter(Boolean)
  return codes.length ? `Cloudflare reports: ${codes.join(', ')}` : undefined
}

async function dnsStatus(creds: Credentials, zone: Zone, tag: string): Promise<{ status: CheckResult['status'], records: DnsRecord[], error?: string } | 'missing'> {
  const res = await call(creds, 'GET', `/zones/${zone.id}/email/sending/subdomains/${encodeURIComponent(tag)}/dns/status`)
  if (res.status === 404) return 'missing'
  if (refused(res)) throw new ProviderPermissionError('domains')
  if (!res.ok) throw fail(res, 'DNS status')
  const body = (res.cf.result ?? {}) as DnsStatus
  const status = body.status === 'ready' ? 'verified' : body.status === 'misconfigured' ? 'failed' : 'pending'
  return { status, records: mapDnsStatus(body), error: status === 'verified' ? undefined : statusProblems(body) }
}

interface RoutingRule { enabled?: boolean, matchers?: { type?: string, field?: string, value?: string }[], actions?: { type?: string, value?: string[] }[], name?: string }

function sendsToWorker(rule: RoutingRule | null | undefined): boolean {
  return !!rule && rule.enabled !== false && (rule.actions ?? []).some(a => a.type === 'worker' && (a.value ?? []).includes(CLOUDFLARE_WORKER_NAME))
}

function describeAction(rule: RoutingRule): string {
  const action = rule.actions?.[0]
  if (!action) return 'Catch-all'
  if (action.type === 'forward') return `Catch-all forwarding to ${(action.value ?? []).join(', ')}`
  if (action.type === 'drop') return 'Catch-all that drops mail'
  if (action.type === 'worker') return `Catch-all sending to the Worker ${(action.value ?? []).join(', ')}`
  return `Catch-all (${action.type})`
}

function receivingMx(domain: string, status: DnsRecord['status'] = 'pending'): DnsRecord[] {
  return [1, 2, 3].map(n => ({ role: 'receive' as const, type: 'MX' as const, name: domain, value: `route${n}.mx.cloudflare.net`, priority: 10 * n, status }))
}

// Cloudflare's lists that the kernel's lists stand for; manual and policy entries stay.
const LIST_REASONS: Record<ProviderList, string[]> = {
  bounce: ['hard_bounce', 'soft_bounce'],
  complaint: ['complaint'],
  unsubscribe: []
}

export const cloudflareProvider: MailProvider = {
  id: 'cloudflare',
  label: 'Cloudflare',
  credentialFields: [
    { key: 'accountId', label: 'Account ID', secret: false, env: 'MAIL_CLOUDFLARE_ACCOUNT_ID', help: 'On the account\'s home page in the Cloudflare dashboard, under Account details.' },
    { key: 'apiToken', label: 'API token', secret: true, env: 'MAIL_CLOUDFLARE_API_TOKEN', help: 'My Profile → API Tokens → Create Token, with Email Sending: Edit and Zone: Read. Add Zone Settings: Read and Email Routing Rules: Read to have receiving checked too.' }
  ],
  supports: { send: true, receive: true, events: false },
  webhookScope: 'domain',
  receivesAt: exchange => INBOUND_MX.test(exchange),
  notes: {
    send: 'Sends only from domains on Cloudflare DNS in this account, transactional mail only. Email Service posts no bounce or complaint events here: Cloudflare\'s own suppression list stops repeat sends instead.',
    receive: 'Receives only on a zone\'s own domain (example.org, not mail.example.org): Email Routing\'s catch-all rule, which hands every address to the Worker, exists only there. The Worker\'s posts are unsigned, so the inbound URL is the only check. Keep it in the Worker as a secret.'
  },

  async verifyCredentials(creds, domain) {
    if (!creds.accountId || !creds.apiToken) return { ok: false, error: 'Enter the Cloudflare account ID and an API token' }
    const caps: Capabilities = {}

    // An empty body fails the schema check after the token's permission check, so nothing is sent.
    const probe = await call(creds, 'POST', `${account(creds)}/email/sending/send_raw`, {})
    const codes = errorCodes(probe)
    if (probe.status === 401) return { ok: false, error: 'Cloudflare rejected the token' }
    if (probe.status === 404) return { ok: false, error: 'Cloudflare found no account with that ID' }
    if (probe.status === 429 || probe.status >= 500) return { ok: false, error: describe(probe), retryable: true }
    const accountProblem = codes.map(c => ACCOUNT_ERRORS[c]).find(Boolean)
    if (accountProblem) return { ok: false, error: accountProblem }
    if (probe.status === 403) caps.send = false
    else if (probe.status === 400) caps.send = true
    else return { ok: false, error: describe(probe) }

    if (caps.send) {
      const list = await call(creds, 'GET', `${account(creds)}/email/sending/suppressions?per_page=1`)
      if (list.ok) caps.suppressionLists = true
      else if (refused(list)) caps.suppressionLists = false
    } else {
      caps.suppressionLists = false
    }

    if (domain) {
      // The probe above is account-wide, so a domain Cloudflare doesn't send from fails here.
      let problem: string | undefined
      // Unknown on a failed lookup: automatic setup tries and records what it finds.
      try {
        const zone = await findZone(creds, domain)
        if (zone === 'refused') caps.domains = false
        else if (!zone) problem = `${domain} is on no Cloudflare DNS zone in this account`
        else {
          const found = await findSendingDomain(creds, zone, domain)
          if (found === 'refused') caps.domains = false
          else {
            caps.domains = caps.send
            if (!found) problem = `Cloudflare Email Service hasn't onboarded ${domain}`
            else if (!found.enabled) problem = `Cloudflare hasn't turned on sending for ${domain} yet; its DNS records may still be pending`
          }
        }
      } catch {}
      if (problem && caps.send) return { ok: false, error: problem }
    }
    return { ok: true, capabilities: caps }
  },

  manualSetup(domain, role, urls): ManualStep[] {
    if (role === 'send') {
      return [
        { title: `Onboard ${domain} in Cloudflare Email Service`, detail: 'Compute → Email Service → Email Sending → Onboard Domain, and pick the domain. It must be on Cloudflare DNS in the account whose ID is set here. Skip this if it is already there.', check: 'provider-domain' },
        { title: 'Let Cloudflare add its DNS records', detail: 'Cloudflare adds the records on cf-bounce and _dmarc itself. Email Sending → Settings shows when they are healthy; they are listed here too once Cloudflare has the domain.', check: 'provider-dns' }
      ]
    }
    return [
      { title: `Turn on Email Routing for ${domain}`, detail: 'Compute → Email Service → Email Routing, pick the domain and turn it on. Cloudflare replaces the MX records with its own, so mail stops going wherever it went before.', check: 'routing-enabled' },
      {
        title: `Create a Worker named ${CLOUDFLARE_WORKER_NAME}`,
        detail: 'Workers & Pages → Create → Start with Hello World, name it, deploy, then Edit code and replace the code with the script below. Under Settings → Variables and Secrets add a Secret named INBOUND_URL with the URL below. Rotating this account\'s webhook URLs changes it: update the secret then, or mail waits at the sending servers.',
        values: [{ label: 'Worker script', value: CLOUDFLARE_INBOUND_WORKER }, { label: 'INBOUND_URL', value: urls.inboundMime }]
      },
      {
        title: 'Send every address to the Worker',
        detail: `Email Routing → Routing Rules → Catch-all address → Edit: Action "Send to a Worker", Destination ${CLOUDFLARE_WORKER_NAME}. Save and make sure it shows as Active. Named rules (forwarding a few addresses elsewhere) still take their own mail first.`,
        check: 'route'
      },
      { title: 'Verify receiving', detail: 'Press Verify receiving once the steps above are done: a probe message goes to the domain, and receiving is verified when it arrives here.', check: 'probe' }
    ]
  },

  // Reads only: the sending domain and its DNS status, and Email Routing's state and catch-all.
  async inspectDomain(creds, domain, _urls, { receive }): Promise<DomainInspection> {
    const seen: DomainInspection = { domain: null, webhooks: null, route: null, checks: [] }
    if (!creds.accountId || !creds.apiToken) return seen
    const zone = await findZone(creds, domain)
    if (zone === 'refused') return seen
    if (!zone) {
      seen.domain = { exists: false, records: [] }
      seen.checks!.push({ role: 'send', key: 'zone', label: `${domain} is on Cloudflare DNS in this account`, ok: false, detail: 'No zone found for it. The token also needs Zone: Read to see one' })
      return seen
    }

    const routing = receive ? await call(creds, 'GET', `/zones/${zone.id}/email/routing`) : null
    const route = routing?.ok ? (routing.cf.result ?? {}) as { enabled?: boolean, status?: string } : null
    const routingReady = route?.enabled === true && route.status === 'ready'

    const found = await findSendingDomain(creds, zone, domain)
    if (found === null) seen.domain = { exists: false, records: [] }
    else if (found !== 'refused') {
      const status = await dnsStatus(creds, zone, found.tag).catch(() => null)
      const records = status && status !== 'missing' ? status.records : []
      seen.domain = { exists: true, records: [...records, ...(receive ? receivingMx(domain, routingReady ? 'verified' : 'pending') : [])] }
      if (!found.enabled) seen.checks!.push({ role: 'send', key: 'sending-enabled', label: 'Sending is turned on for the domain in Cloudflare', ok: false })
    }

    if (receive) {
      const apex = zone.name === domain
      seen.checks!.push({ role: 'receive', key: 'apex', label: `${domain} is the zone's own domain`, ok: apex, ...(apex ? {} : { detail: `Email Routing's catch-all works only on ${zone.name}` }) })
      if (route) {
        seen.checks!.push({ role: 'receive', key: 'routing-enabled', label: 'Email Routing is on and its DNS records are in place', ok: routingReady, ...(route.status && route.status !== 'ready' ? { detail: `Status: ${route.status}` } : {}) })
      }
      if (apex) {
        const catchAll = await call(creds, 'GET', `/zones/${zone.id}/email/routing/rules/catch_all`)
        if (catchAll.ok) {
          const rule = (catchAll.cf.result ?? null) as RoutingRule | null
          const ours = sendsToWorker(rule)
          const conflict = rule && rule.enabled !== false && !ours ? describeAction(rule) : undefined
          seen.route = { ok: ours, ...(conflict ? { conflict } : {}) }
        }
      } else {
        seen.route = { ok: false }
      }
    }
    return seen
  },

  async send(creds, msg): Promise<ProviderSendResult> {
    if (!creds.accountId || !creds.apiToken) return { status: 'failed', retryable: false, error: 'No Cloudflare account ID or API token', keyRejected: true }
    const raw = await buildMime(msg)
    // The envelope sender is on the onboarded sending domain, even when the From domain differs.
    const local = msg.from.address.slice(0, msg.from.address.lastIndexOf('@'))
    const res = await call(creds, 'POST', `${account(creds)}/email/sending/send_raw`, {
      from: `${local}@${msg.domain}`,
      recipients: [msg.to],
      mime_message: raw.toString('utf8')
    }, msg.signal)
    const codes = errorCodes(res)
    if (res.status === 401 || codes.some(c => TOKEN_ERRORS.has(c))) return { status: 'failed', retryable: false, error: `Cloudflare refused the token (${res.status})`, keyRejected: true }
    // 409: the domain's setup is still in progress at Cloudflare.
    if (res.status === 429 || res.status === 409 || res.status >= 500) return { status: 'failed', retryable: true, error: describe(res) }
    if (!res.ok) return { status: 'failed', retryable: false, error: describe(res) }
    const result = (res.cf.result ?? {}) as { message_id?: string, permanent_bounces?: string[], suppressed_recipients?: string[] }
    const to = msg.to.toLowerCase()
    if ((result.permanent_bounces ?? []).some(a => a.toLowerCase() === to)) return { status: 'failed', retryable: false, error: 'Cloudflare reports a permanent bounce for the recipient' }
    if ((result.suppressed_recipients ?? []).some(a => a.toLowerCase() === to)) return { status: 'failed', retryable: false, error: 'The recipient is on Cloudflare\'s suppression list' }
    return { status: 'sent', providerMessageId: result.message_id ?? null, messageId: msg.messageId }
  },

  async provisionDomain(creds, domain, role) {
    if (role === 'receive') {
      // The catch-all rule it would take over may be forwarding the zone's mail elsewhere.
      throw new Error('Cloudflare receiving is set up by hand')
    }
    const zone = await requireZone(creds, domain)
    let found = await findSendingDomain(creds, zone, domain)
    if (found === 'refused') throw new ProviderPermissionError('domains')
    let created = false
    if (!found) {
      const res = await call(creds, 'POST', `/zones/${zone.id}/email/sending/subdomains`, { name: domain })
      if (refused(res)) throw new ProviderPermissionError('domains')
      if (!res.ok) throw fail(res, 'sending domain create')
      found = res.cf.result as SendingDomain
      created = true
    }
    // Once the domain is created its refs must be kept, so it is removed with the app's domain; the check reads the records later.
    const status = await dnsStatus(creds, zone, found.tag).catch((err) => {
      if (created) return 'missing' as const
      throw err
    })
    const records = status === 'missing' ? [] : status.records
    return { records, refs: { zoneId: zone.id, sendingDomainId: found.tag, created }, dkimSelector: found.dkim_selector || 'cf-bounce' }
  },

  async checkDomain(creds, domain, _role, refs): Promise<CheckResult> {
    const zone = refs.zoneId ? { id: String(refs.zoneId), name: domain } : await requireZone(creds, domain)
    const tag = refs.sendingDomainId ? String(refs.sendingDomainId) : null
    const found = tag ? { tag } : await findSendingDomain(creds, zone, domain)
    if (found === 'refused') throw new ProviderPermissionError('domains')
    if (!found) return { status: 'failed', records: [], error: 'The sending domain was removed at Cloudflare' }
    const status = await dnsStatus(creds, zone, found.tag)
    if (status === 'missing') return { status: 'failed', records: [], error: 'The sending domain was removed at Cloudflare' }
    return status
  },

  async deprovisionDomain(creds, _domain, refs) {
    if (refs.created && refs.zoneId && refs.sendingDomainId) {
      const res = await call(creds, 'DELETE', `/zones/${encodeURIComponent(String(refs.zoneId))}/email/sending/subdomains/${encodeURIComponent(String(refs.sendingDomainId))}`)
      if (refused(res)) throw new ProviderPermissionError('domains')
      if (!res.ok && res.status !== 404) throw fail(res, 'sending domain delete')
    }
  },

  providerSuppression: {
    mode: caps => caps.suppressionLists ? 'mirrored' : 'unmanaged',
    async release(creds, domain, address, list) {
      const reasons = LIST_REASONS[list]
      if (!reasons.length) return
      const res = await call(creds, 'GET', `${account(creds)}/email/sending/suppressions?email=${encodeURIComponent(address)}&per_page=100`)
      if (refused(res)) throw new ProviderPermissionError('suppressionLists')
      if (!res.ok) throw fail(res, 'suppression lookup')
      const entries = (Array.isArray(res.cf.result) ? res.cf.result : []) as { id: string, email?: string, reason?: string, read_only?: boolean, scope?: { type?: string, value?: string } }[]
      const mine = entries.filter(e => e.email?.toLowerCase() === address.toLowerCase()
        && reasons.includes(e.reason ?? '')
        && !e.read_only
        && (e.scope?.type !== 'sending_domain' || e.scope.value?.toLowerCase() === domain))
      for (const entry of mine) {
        const del = await call(creds, 'DELETE', `${account(creds)}/email/sending/suppressions/${encodeURIComponent(entry.id)}`)
        if (refused(del)) throw new ProviderPermissionError('suppressionLists')
        if (!del.ok && del.status !== 404) throw fail(del, 'suppression release')
      }
    }
  },

  async handleWebhook(_creds, req) {
    if (req.kind === 'events') return { type: 'rejected', reason: 'Cloudflare Email Service posts no events' }
    // The Worker's posts are unsigned: the URL token, checked by the kernel, is the only check.
    if (!req.rawBody.length) return { type: 'rejected', reason: 'The Worker must post the raw message' }
    const headers = lowerHeaders(req.headers)
    const to = (headers['x-envelope-to'] ?? '').split(',').map(s => s.trim()).filter(Boolean)
    // Email Routing's verdict is only an Authentication-Results header inside the message, so the kernel verifies DKIM.
    const mail = await parseInbound(req.rawBody, { to, from: headers['x-envelope-from'] || null })
    return { type: 'inbound', mail }
  }
}
