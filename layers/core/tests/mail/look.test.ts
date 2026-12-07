// The email look routes: the host's on /api/admin/mail/look and an org's on
// /api/o/<slug>/mail/look. Each stores only what was chosen, an org's look
// starts from the host's, and the sample email follows both.
import { describe, it, expect, afterAll, beforeAll } from 'vitest'
import { getHostAdminDb, type AuthHeaders } from '../helpers'
import { addMembership, api, apiError, cleanupCoreMailData, createMailAdmin, createMailOrg, createMailUser, sentTo, tenancyLoaded } from './helpers'

interface Look { name: string, logoUrl: string | null, color: string, footer: string }
interface LookResponse { inherited: Look, overrides: Partial<Look>, logoUpload: { can_upload: boolean } }

// A 1×1 transparent PNG.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64')

describe('email look', () => {
  const sql = getHostAdminDb()
  let admin: AuthHeaders
  let adminEmail: string

  beforeAll(async () => {
    const a = await createMailAdmin(sql)
    admin = a.auth
    adminEmail = a.user.email
    await sql`DELETE FROM core_host_settings WHERE namespace = 'core' AND key = 'email_look'`
  })

  afterAll(async () => {
    await sql`DELETE FROM core_host_settings WHERE namespace = 'core' AND key = 'email_look'`
    await cleanupCoreMailData(sql)
  })

  it('stores only the host\'s chosen fields and previews unsaved ones', async () => {
    const start = await api<LookResponse>('/api/admin/mail/look', admin)
    expect(start.overrides).toEqual({})
    expect(start.inherited.color).toBe('#111827')

    const saved = await api<LookResponse>('/api/admin/mail/look', { method: 'PUT', body: { name: 'Go Apps', color: '#1F6F43', footer: '' }, ...admin })
    expect(saved.overrides).toEqual({ name: 'Go Apps', color: '#1f6f43' })
    const [row] = await sql<{ value: unknown }[]>`SELECT value FROM core_host_settings WHERE namespace = 'core' AND key = 'email_look'`
    expect(row!.value).toEqual({ name: 'Go Apps', color: '#1f6f43' })

    const preview = await api<{ html: string }>('/api/admin/mail/look/preview', { method: 'POST', body: { name: 'Go Apps', color: '#7c3aed', footer: 'PO Box 1' }, ...admin })
    expect(preview.html).toContain('background-color: #7c3aed')
    expect(preview.html).toContain('PO Box 1')
    expect(preview.html).toContain('Go Apps</h1>')

    expect((await apiError('/api/admin/mail/look', { method: 'PUT', body: { color: 'green' }, ...admin })).statusCode).toBe(400)

    const cleared = await api<LookResponse>('/api/admin/mail/look', { method: 'PUT', body: { name: '', color: '', footer: '' }, ...admin })
    expect(cleared.overrides).toEqual({})
    expect(await sql`SELECT 1 FROM core_host_settings WHERE namespace = 'core' AND key = 'email_look'`).toHaveLength(0)
  })

  it('sends the sample to the admin asking', async () => {
    const res = await api<{ to: string, result: { status: string } }>('/api/admin/mail/look/test', { method: 'POST', ...admin })
    expect(res.to).toBe(adminEmail)
    expect(['sent', 'queued']).toContain(res.result.status)
    expect((await sentTo(adminEmail)).some(m => m.subject === 'How your email looks')).toBe(true)
  })

  it('is for host admins only', async () => {
    const user = await createMailUser(sql)
    expect((await apiError('/api/admin/mail/look', user.auth)).statusCode).toBe(403)
    expect((await apiError('/api/admin/mail/look', { method: 'PUT', body: { color: '#000000' }, ...user.auth })).statusCode).toBe(403)
  })

  it('uploads and removes a logo when public storage is set up', async () => {
    const start = await api<LookResponse>('/api/admin/mail/look', admin)
    if (!start.logoUpload.can_upload) return
    const body = new FormData()
    body.append('file', new Blob([PNG], { type: 'image/png' }), 'logo.png')
    const up = await api<LookResponse>('/api/admin/mail/look/logo', { method: 'POST', body, ...admin })
    expect(up.overrides.logoUrl).toMatch(/^https?:\/\/.+\.png$/)
    const removed = await api<LookResponse>('/api/admin/mail/look/logo', { method: 'DELETE', ...admin })
    expect(removed.overrides.logoUrl).toBeUndefined()
  })

  describe('an org\'s look', () => {
    let multi = false
    let orgA: { id: string, slug: string }
    let orgB: { id: string, slug: string }
    let adminA: AuthHeaders
    let adminB: AuthHeaders
    let member: AuthHeaders

    beforeAll(async () => {
      multi = await tenancyLoaded(sql)
      if (!multi) return
      orgA = await createMailOrg(sql)
      orgB = await createMailOrg(sql)
      const a = await createMailUser(sql)
      const b = await createMailUser(sql)
      const m = await createMailUser(sql)
      await addMembership(sql, a.user.id, orgA.id, ['admin'])
      await addMembership(sql, b.user.id, orgB.id, ['admin'])
      await addMembership(sql, m.user.id, orgA.id, ['member'])
      adminA = a.auth
      adminB = b.auth
      member = m.auth
    })

    it('starts from the host\'s look and keeps its own choices to itself', async () => {
      if (!multi) return
      await api('/api/admin/mail/look', { method: 'PUT', body: { color: '#1f6f43', footer: 'Host footer' }, ...admin })

      const before = await api<LookResponse>(`/api/o/${orgA.slug}/mail/look`, adminA)
      expect(before.inherited).toMatchObject({ color: '#1f6f43', footer: 'Host footer' })
      expect(before.overrides).toEqual({})

      const saved = await api<LookResponse>(`/api/o/${orgA.slug}/mail/look`, { method: 'PUT', body: { name: 'Prayer Tools', color: '#b45309' }, ...adminA })
      expect(saved.overrides).toEqual({ name: 'Prayer Tools', color: '#b45309' })

      const preview = await api<{ html: string }>(`/api/o/${orgA.slug}/mail/look/preview`, { method: 'POST', body: saved.overrides, ...adminA })
      expect(preview.html).toContain('background-color: #b45309')
      expect(preview.html).toContain('Host footer')

      const other = await api<LookResponse>(`/api/o/${orgB.slug}/mail/look`, adminB)
      expect(other.overrides).toEqual({})
      expect(other.inherited.color).toBe('#1f6f43')
    })

    it('needs org.mail.manage', async () => {
      if (!multi) return
      expect((await apiError(`/api/o/${orgA.slug}/mail/look`, member)).statusCode).toBe(403)
      expect((await apiError(`/api/o/${orgA.slug}/mail/look`, { method: 'PUT', body: { color: '#000000' }, ...member })).statusCode).toBe(403)
    })
  })
})
