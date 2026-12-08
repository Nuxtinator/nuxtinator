// Putting the person who sent feedback in the CRM (POST
// /api/feedback/items/:id/contact) and the feedback panel on a contact's page
// (GET /api/feedback/contacts/:id/items). The email address links them, so
// later feedback from it matches the contact without another click.
import { describe, it, expect, afterEach } from 'vitest'
import { $fetch } from '@nuxt/test-utils/e2e'
import {
  getHostAdminDb,
  cleanupFeedbackTestData,
  createFeedbackOrgWith,
  addFeedbackMember,
  withOrgHeader,
  createTestProject,
  submitTestFeedback
} from '../helpers'

interface Info {
  submitter: {
    contacts: Array<{ id: string, name: string }>
    contactActions: { create: boolean, link: boolean }
  }
}

describe('feedback senders as CRM contacts', () => {
  const sql = getHostAdminDb()

  afterEach(async () => {
    await sql`
      DELETE FROM records_entries
      WHERE record_type = 'contacts' AND org_id IN (SELECT id FROM orgs WHERE slug LIKE 'test-feedback-%')
    `
    await sql`DELETE FROM crm_channels WHERE org_id IN (SELECT id FROM orgs WHERE slug LIKE 'test-feedback-%')`
    await cleanupFeedbackTestData(sql)
  })

  async function setup(opts: { crm?: boolean } = {}) {
    const { org, auth } = await createFeedbackOrgWith(sql, ['admin'])
    const crm = opts.crm !== false
    await sql`INSERT INTO apps (id, status) VALUES ('crm', 'available') ON CONFLICT (id) DO UPDATE SET status = coalesce(apps.status, 'available')`
    await sql`INSERT INTO org_apps (org_id, app_id, enabled, source) VALUES (${org.id}, 'crm', ${crm}, 'org_admin') ON CONFLICT (org_id, app_id) DO UPDATE SET enabled = excluded.enabled`
    const h = withOrgHeader(auth, org.slug)
    const project = await createTestProject(sql, { org_id: org.id })
    return { org, h, project }
  }

  const info = (h: object, item: string) => $fetch<Info>(`/api/feedback/items/${item}/info`, h)
  const addContact = (h: object, item: string, body: { name: string } | { contactId: string }) =>
    $fetch<{ id: string, name: string }>(`/api/feedback/items/${item}/contact`, { method: 'POST', body, ...h })
  const contactItems = (h: object, contact: string) =>
    $fetch<{ items: Array<{ id: string }> }>(`/api/feedback/contacts/${contact}/items`, h)

  it('creates a contact that later feedback from the same address matches', async () => {
    const s = await setup()
    const first = await submitTestFeedback(sql, s.project.id, { name: 'Ana', email: 'test-feedback-ana@example.com' })

    expect((await info(s.h, first)).submitter).toMatchObject({ contacts: [], contactActions: { create: true, link: true } })

    const contact = await addContact(s.h, first, { name: 'Ana Lima' })
    expect(contact.name).toBe('Ana Lima')
    expect((await info(s.h, first)).submitter).toMatchObject({
      contacts: [{ id: contact.id, name: 'Ana Lima' }],
      contactActions: { create: false, link: false }
    })

    const second = await submitTestFeedback(sql, s.project.id, { name: 'Ana', email: 'Test-Feedback-Ana@example.com' })
    expect((await info(s.h, second)).submitter.contacts).toEqual([{ id: contact.id, name: 'Ana Lima' }])

    const record = await $fetch<{ fields: { submitter: { url?: string } } }>(`/api/records/entries/feedback/${second}`, s.h)
    expect(record.fields.submitter.url).toBe(`/crm/contacts/${contact.id}`)

    const listed = await contactItems(s.h, contact.id)
    expect(listed.items.map(i => i.id).sort()).toEqual([first, second].sort())
  })

  it('adds the address to an existing contact', async () => {
    const s = await setup()
    const existing = await $fetch<{ id: string }>('/api/records/entries/contacts', { method: 'POST', body: { fields: { name: 'Bo Chen' } }, ...s.h })
    const item = await submitTestFeedback(sql, s.project.id, { name: 'Bo', email: 'test-feedback-bo@example.com' })

    const contact = await addContact(s.h, item, { contactId: existing.id })
    expect(contact).toEqual({ id: existing.id, name: 'Bo Chen' })
    expect((await info(s.h, item)).submitter.contacts).toEqual([{ id: existing.id, name: 'Bo Chen' }])
    expect((await contactItems(s.h, existing.id)).items.map(i => i.id)).toEqual([item])
  })

  it('refuses a second contact for an address a contact already holds', async () => {
    const s = await setup()
    const item = await submitTestFeedback(sql, s.project.id, { email: 'test-feedback-cy@example.com' })
    await addContact(s.h, item, { name: 'Cy' })
    await expect(addContact(s.h, item, { name: 'Cy again' })).rejects.toMatchObject({ statusCode: 409 })
  })

  it('offers nothing when the org hasn\'t turned the CRM on', async () => {
    const s = await setup({ crm: false })
    const item = await submitTestFeedback(sql, s.project.id, { email: 'test-feedback-dee@example.com' })
    expect((await info(s.h, item)).submitter).toMatchObject({ contacts: [], contactActions: { create: false, link: false } })
    await expect(addContact(s.h, item, { name: 'Dee' })).rejects.toMatchObject({ statusCode: 404 })
  })

  it('leaves items from a project limited to other teams off the contact\'s page', async () => {
    const s = await setup()
    const member = await addFeedbackMember(sql, s.org.id, ['member'])
    const memberH = withOrgHeader(member.auth, s.org.slug)
    await $fetch(`/api/o/${s.org.slug}/groups/mode`, { method: 'PUT', body: { mode: 'teams' }, ...s.h })
    const group = await $fetch<{ id: string }>(`/api/o/${s.org.slug}/groups`, { method: 'POST', body: { name: 'test-feedback-ops' }, ...s.h })
    const limited = await createTestProject(sql, { org_id: s.org.id, name: 'test-feedback-limited' })
    await sql`UPDATE projects SET visibility = 'teams' WHERE id = ${limited.id}`
    await sql`INSERT INTO feedback_project_teams (container_id, group_id, org_id) VALUES (${limited.id}, ${group.id}, ${s.org.id})`

    const email = 'test-feedback-eve@example.com'
    const open = await submitTestFeedback(sql, s.project.id, { email })
    const hidden = await submitTestFeedback(sql, limited.id, { email })
    const contact = await addContact(memberH, open, { name: 'Eve' })

    expect((await contactItems(memberH, contact.id)).items.map(i => i.id)).toEqual([open])
    expect((await contactItems(s.h, contact.id)).items.map(i => i.id)).not.toContain(hidden)
  })
})
