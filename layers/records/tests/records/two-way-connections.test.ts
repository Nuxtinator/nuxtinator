// A connection made two-way in the schema builder (a site's server, listed on
// the server as its sites): the pair, links set from either side stored once,
// filters and boards on both sides, no access along the link, making an
// existing one-way field two-way, and what deleting either half does.
import { describe, it, expect, afterEach } from 'vitest'
import { $fetch } from '@nuxt/test-utils/e2e'
import {
  getHostAdminDb,
  cleanupRecordsTestData,
  createRecordsOrgWith,
  addRecordsMember,
  withOrgHeader,
  issueMcpBearer,
  callMcpTool,
  type McpToolResult
} from '../helpers'

const sql = getHostAdminDb()
afterEach(async () => {
  await cleanupRecordsTestData(sql)
})

type Opts = ReturnType<typeof withOrgHeader>

const SITE = 'test_site'
const SERVER = 'test_server'
/** The primary, on sites. */
const RUNS_ON = 'runs_on'
/** The mirror, on servers: its key comes from its label. */
const SITES = 'sites'

interface RecordDetail {
  id: string
  fields: Record<string, unknown>
}
interface FieldDef {
  key: string
  label: string
  pair: string | null
  reverseKey: string | null
  target: string | null
}

async function create(opts: Opts, type: string, fields: Record<string, unknown>): Promise<RecordDetail> {
  return await $fetch<RecordDetail>(`/api/records/entries/${type}`, { method: 'POST', body: { fields }, ...opts })
}

async function patch(opts: Opts, type: string, id: string, fields: Record<string, unknown>): Promise<RecordDetail> {
  return await $fetch<RecordDetail>(`/api/records/entries/${type}/${id}`, { method: 'PATCH', body: { fields }, ...opts })
}

async function read(opts: Opts, type: string, id: string): Promise<RecordDetail> {
  return await $fetch<RecordDetail>(`/api/records/entries/${type}/${id}`, opts)
}

async function canSee(opts: Opts, type: string, id: string): Promise<boolean> {
  return await read(opts, type, id).then(() => true, () => false)
}

const ids = (value: unknown) => (value as Array<{ id: string }>).map(v => v.id).sort()

async function fieldsOf(opts: Opts, type: string): Promise<FieldDef[]> {
  return (await $fetch<{ fields: FieldDef[] }>(`/api/records/schema/types/${type}/fields`, opts)).fields
}

async function addField(opts: Opts, type: string, body: Record<string, unknown>) {
  return await $fetch(`/api/records/schema/types/${type}/fields`, { method: 'POST', body, ...opts })
}

async function linkRows(id: string): Promise<Array<{ field_key: string, from_record_id: string, to_record_id: string }>> {
  return await sql`
    SELECT field_key, from_record_id, to_record_id FROM records_connections
    WHERE from_record_id = ${id} OR to_record_id = ${id}
  `
}

// An org whose admin made Sites and Servers, with or without the two-way link.
async function setup(twoWay = true) {
  const { org, auth, user } = await createRecordsOrgWith(sql, ['admin'])
  const admin = withOrgHeader(auth, org.slug)
  for (const [typeKey, label, labelSingular] of [[SITE, 'Sites', 'Site'], [SERVER, 'Servers', 'Server']]) {
    await $fetch('/api/records/schema/types', { method: 'POST', body: { typeKey, label, labelSingular }, ...admin })
  }
  await addField(admin, SITE, {
    fieldKey: RUNS_ON,
    kind: 'connection',
    label: 'Runs on',
    target: SERVER,
    ...(twoWay ? { reverse: { label: 'Sites' } } : {})
  })
  const owner = await addRecordsMember(sql, org.id)
  const sam = await addRecordsMember(sql, org.id)
  return {
    org,
    adminId: user.id,
    admin,
    owner: withOrgHeader(owner.auth, org.slug),
    sam: withOrgHeader(sam.auth, org.slug),
    samId: sam.user.id
  }
}

describe('two-way connections', () => {
  it('makes the field and its mirror on the target type, and keeps the key to the pair', async () => {
    const { admin } = await setup()
    const primary = (await fieldsOf(admin, SITE)).find(f => f.key === RUNS_ON)
    expect(primary).toMatchObject({ pair: 'primary', target: SERVER, reverseKey: SITES })
    const mirror = (await fieldsOf(admin, SERVER)).find(f => f.key === SITES)
    expect(mirror).toMatchObject({ pair: 'mirror', target: SITE, reverseKey: RUNS_ON, label: 'Sites' })

    // The mirror finds links by the primary's key alone, so no other connection may use it.
    const clash = await addField(admin, 'item', { fieldKey: RUNS_ON, kind: 'connection', label: 'Clash', target: SERVER }).catch(e => e)
    expect(clash.statusCode).toBe(409)
    const nested = await addField(admin, SITE, {
      fieldKey: 'hosts', kind: 'connection', label: 'Hosts', target: SERVER, nesting: 'children', reverse: { label: 'Host' }
    }).catch(e => e)
    expect(nested.statusCode).toBe(400)

    // A mirror stores no links under its own key, so another type's mirror may share it.
    await addField(admin, SITE, { fieldKey: 'listed_in', kind: 'connection', label: 'Listed in', target: 'item', reverse: { label: 'Sites' } })
    expect((await fieldsOf(admin, 'item')).find(f => f.key === SITES)).toMatchObject({ pair: 'mirror', reverseKey: 'listed_in' })
  })

  it('a link set on either side shows on both and is stored once', async () => {
    const { owner } = await setup()
    const box = await create(owner, SERVER, { name: 'test-records box-1' })
    const blog = await create(owner, SITE, { name: 'test-records blog', [RUNS_ON]: [box.id] })
    expect(ids((await read(owner, SERVER, box.id)).fields[SITES])).toEqual([blog.id])

    // Set from the server's side: stored as the site's link.
    const shop = await create(owner, SITE, { name: 'test-records shop' })
    await patch(owner, SERVER, box.id, { [SITES]: [blog.id, shop.id] })
    expect(ids((await read(owner, SITE, shop.id)).fields[RUNS_ON])).toEqual([box.id])
    expect((await linkRows(box.id)).map(r => r.field_key)).toEqual([RUNS_ON, RUNS_ON])

    // Removed from the server's side, it leaves the site too.
    await patch(owner, SERVER, box.id, { [SITES]: [shop.id] })
    expect(ids((await read(owner, SITE, blog.id)).fields[RUNS_ON])).toEqual([])

    // Filters read both ways.
    const byServer = await $fetch<{ items: Array<{ id: string }> }>(`/api/records/entries/${SITE}`, {
      query: { filters: JSON.stringify({ [RUNS_ON]: box.id }) }, ...owner
    })
    expect(byServer.items.map(i => i.id)).toEqual([shop.id])
    const bySite = await $fetch<{ items: Array<{ id: string }> }>(`/api/records/entries/${SERVER}`, {
      query: { filters: JSON.stringify({ [SITES]: shop.id }) }, ...owner
    })
    expect(bySite.items.map(i => i.id)).toEqual([box.id])
  })

  it('gives no access along the link, and links only records the caller can see', async () => {
    const { owner, sam, samId } = await setup()
    const box = await create(owner, SERVER, { name: 'test-records private box' })
    const blog = await create(owner, SITE, { name: 'test-records shared blog', [RUNS_ON]: [box.id] })
    await $fetch(`/api/records/entries/${SITE}/${blog.id}/shares`, { method: 'POST', body: { userId: samId, level: 'edit' }, ...owner })
    expect(await canSee(sam, SITE, blog.id)).toBe(true)
    expect(await canSee(sam, SERVER, box.id)).toBe(false)

    // From either side, a record Sam can't see can't be linked.
    const own = await create(sam, SITE, { name: 'test-records sam site' })
    const refused = await patch(sam, SITE, own.id, { [RUNS_ON]: [box.id] }).catch(e => e)
    expect(refused.statusCode).toBe(400)
    const ownBox = await create(sam, SERVER, { name: 'test-records sam box' })
    const fromMirror = await patch(sam, SERVER, ownBox.id, { [SITES]: [own.id, (await create(owner, SITE, { name: 'test-records hidden' })).id] }).catch(e => e)
    expect(fromMirror.statusCode).toBe(400)
    // A link the record already holds stays when the list is saved whole.
    await patch(sam, SITE, blog.id, { [RUNS_ON]: [box.id] })
    expect(ids((await read(owner, SITE, blog.id)).fields[RUNS_ON])).toEqual([box.id])
  })

  it('a change from the mirror\'s side needs edit access to each record it changes, and bumps it', async () => {
    const { admin, owner, sam, samId } = await setup()
    const samBox = await create(sam, SERVER, { name: 'test-records sam box' })
    const shop = await create(owner, SITE, { name: 'test-records shop' })
    await $fetch(`/api/records/entries/${SITE}/${shop.id}/shares`, { method: 'POST', body: { userId: samId }, ...owner })
    const secret = await create(admin, SITE, { name: 'test-records secret', [RUNS_ON]: [samBox.id] })
    await $fetch(`/api/records/schema/types/${SITE}/role-grants`, { method: 'PUT', body: { grants: { member: { update: false } } }, ...admin })

    // Sam sees shop but can't edit it, so he can't change its "Runs on" from his server.
    const added = await patch(sam, SERVER, samBox.id, { [SITES]: [shop.id] }).catch(e => e)
    expect(added.statusCode).toBe(403)
    await patch(admin, SITE, shop.id, { [RUNS_ON]: [samBox.id] })
    const removed = await patch(sam, SERVER, samBox.id, { [SITES]: [] }).catch(e => e)
    expect(removed.statusCode).toBe(403)

    // A full-list save leaves alone the sites he can't open.
    await patch(sam, SERVER, samBox.id, { [SITES]: [shop.id] })
    expect(ids((await read(admin, SITE, secret.id)).fields[RUNS_ON])).toEqual([samBox.id])

    // A site linked from the server's side counts as updated.
    const blog = await create(owner, SITE, { name: 'test-records blog' })
    const box = await create(owner, SERVER, { name: 'test-records box' })
    await sql`UPDATE records_entries SET updated_at = now() - interval '1 day' WHERE id = ${blog.id}`
    await patch(admin, SERVER, box.id, { [SITES]: [blog.id] })
    const [row] = await sql<Array<{ fresh: boolean }>>`SELECT updated_at > now() - interval '1 minute' AS fresh FROM records_entries WHERE id = ${blog.id}`
    expect(row!.fresh).toBe(true)
  })

  it('a copy keeps the primary\'s links, hidden ones too, and never the mirror\'s', async () => {
    const { owner, sam, samId } = await setup()
    const box = await create(owner, SERVER, { name: 'test-records private box' })
    const blog = await create(owner, SITE, { name: 'test-records blog', [RUNS_ON]: [box.id] })
    await $fetch(`/api/records/entries/${SITE}/${blog.id}/shares`, { method: 'POST', body: { userId: samId }, ...owner })

    const duplicate = async (opts: Opts, type: string, id: string) => {
      const view = await $fetch<{ id: string }>('/api/views', {
        method: 'POST',
        body: { name: 'test-records copies', recordTypeKey: type, tab: { layout: 'kanban', definition: { groupField: 'status' } } },
        ...opts
      })
      return (await $fetch<{ id: string }>(`/api/views/${view.id}/cards/${id}/duplicate`, { method: 'POST', ...opts })).id
    }
    const siteCopy = await duplicate(sam, SITE, blog.id)
    expect(ids((await read(sam, SITE, siteCopy)).fields[RUNS_ON])).toEqual([box.id])

    const serverCopy = await duplicate(owner, SERVER, box.id)
    expect(ids((await read(owner, SERVER, serverCopy)).fields[SITES])).toEqual([])
    expect(ids((await read(owner, SITE, blog.id)).fields[RUNS_ON])).toEqual([box.id])
  })

  it('a board counts only the pair\'s links, not another type\'s connection under the mirror\'s key', async () => {
    const { admin, owner } = await setup()
    await $fetch('/api/records/schema/types', { method: 'POST', body: { typeKey: 'test_domain', label: 'Domains', labelSingular: 'Domain' }, ...admin })
    await addField(admin, 'test_domain', { fieldKey: SITES, kind: 'connection', label: 'Sites', target: SITE })
    const box = await create(owner, SERVER, { name: 'test-records box' })
    const blog = await create(owner, SITE, { name: 'test-records blog', [RUNS_ON]: [box.id] })
    await create(owner, 'test_domain', { name: 'test-records blog.example', [SITES]: [blog.id] })

    const view = await $fetch<{ id: string }>('/api/views', {
      method: 'POST',
      body: {
        name: 'test-records sites', recordTypeKey: SITE,
        tab: { layout: 'kanban', definition: { groupField: 'status', cardFields: [RUNS_ON], cardConnections: { [RUNS_ON]: 'count' } } }
      },
      ...owner
    })
    const feed = await $fetch<{ items: Array<{ id: string, progress?: Record<string, { total: number }> }> }>(`/api/views/${view.id}/records`, owner)
    expect(feed.items.find(i => i.id === blog.id)!.progress![RUNS_ON]!.total).toBe(1)
  })

  it('a mirror\'s key can\'t name a parent on another type', async () => {
    const { admin } = await setup(false)
    await addField(admin, 'test_server', { fieldKey: 'racks', kind: 'connection', label: 'Racks', target: 'item', nesting: 'children' })
    const parentKey = (await fieldsOf(admin, 'item')).find(f => f.reverseKey === 'racks')!.key
    const refused = await $fetch(`/api/records/schema/types/${SITE}/fields/${RUNS_ON}`, {
      method: 'PATCH', body: { reverse: { label: 'Sites', key: parentKey } }, ...admin
    }).catch(e => e)
    expect(refused.statusCode).toBe(409)
  })

  it('an existing one-way field becomes two-way with its links', async () => {
    const { admin, owner } = await setup(false)
    const box = await create(owner, SERVER, { name: 'test-records box' })
    const blog = await create(owner, SITE, { name: 'test-records blog', [RUNS_ON]: [box.id] })
    expect((await fieldsOf(admin, SERVER)).some(f => f.key === SITES)).toBe(false)

    await $fetch(`/api/records/schema/types/${SITE}/fields/${RUNS_ON}`, { method: 'PATCH', body: { reverse: { label: 'Sites' } }, ...admin })
    expect((await fieldsOf(admin, SERVER)).find(f => f.key === SITES)).toMatchObject({ pair: 'mirror', reverseKey: RUNS_ON })
    expect(ids((await read(owner, SERVER, box.id)).fields[SITES])).toEqual([blog.id])

    const twice = await $fetch(`/api/records/schema/types/${SITE}/fields/${RUNS_ON}`, {
      method: 'PATCH', body: { reverse: { label: 'More sites' } }, ...admin
    }).catch(e => e)
    expect(twice.statusCode).toBe(409)
  })

  it('a one-way field whose key another type uses stays one-way', async () => {
    const { admin } = await setup(false)
    await addField(admin, 'item', { fieldKey: RUNS_ON, kind: 'connection', label: 'Runs on', target: SERVER })
    const refused = await $fetch(`/api/records/schema/types/${SITE}/fields/${RUNS_ON}`, {
      method: 'PATCH', body: { reverse: { label: 'Sites' } }, ...admin
    }).catch(e => e)
    expect(refused.statusCode).toBe(409)
    expect((await fieldsOf(admin, SERVER)).some(f => f.key === SITES)).toBe(false)
  })

  it('deleting the mirror keeps the links on the primary; deleting the primary takes the mirror', async () => {
    const { admin, owner } = await setup()
    const box = await create(owner, SERVER, { name: 'test-records box' })
    const blog = await create(owner, SITE, { name: 'test-records blog', [RUNS_ON]: [box.id] })

    await $fetch(`/api/records/schema/types/${SERVER}/fields/${SITES}`, { method: 'DELETE', ...admin })
    expect((await fieldsOf(admin, SITE)).find(f => f.key === RUNS_ON)).toMatchObject({ pair: null, reverseKey: null })
    expect(ids((await read(owner, SITE, blog.id)).fields[RUNS_ON])).toEqual([box.id])

    await $fetch(`/api/records/schema/types/${SITE}/fields/${RUNS_ON}`, { method: 'PATCH', body: { reverse: { label: 'Sites' } }, ...admin })
    await $fetch(`/api/records/schema/types/${SITE}/fields/${RUNS_ON}`, { method: 'DELETE', ...admin })
    expect((await fieldsOf(admin, SERVER)).some(f => f.key === SITES)).toBe(false)
  })

  it('deleting the type holding the mirror leaves the primary one-way', async () => {
    const { admin } = await setup()
    await $fetch(`/api/records/schema/types/${SERVER}`, { method: 'DELETE', ...admin })
    expect((await fieldsOf(admin, SITE)).find(f => f.key === RUNS_ON)).toMatchObject({ pair: null, reverseKey: null })
  })

  it('over MCP: made in records_add_field, read in records_get, and grouped on a board from the mirror\'s side', async () => {
    const { org, adminId, owner } = await setup(false)
    const { token } = await issueMcpBearer(sql, adminId, ['records.read', 'records.write', 'records.schema.manage', 'views.use'])
    const data = (res: McpToolResult) => {
      expect(res.isError, res.content.map(c => c.text).join('\n')).toBeFalsy()
      return res.structuredContent!
    }
    const added = data(await callMcpTool(token, 'records_add_field', {
      org: org.slug, type: SITE, field: { key: 'domains', label: 'Domains', kind: 'connection', target: SERVER, reverse: { label: 'Domain sites', key: 'domain_sites' } }
    }))
    expect(added.field).toMatchObject({ key: 'domains', reverseField: { type: SERVER, key: 'domain_sites' } })

    const box = await create(owner, SERVER, { name: 'test-records box' })
    const blog = await create(owner, SITE, { name: 'test-records blog', domains: [box.id] })
    const got = data(await callMcpTool(token, 'records_get', { org: org.slug, type: SERVER, id: box.id }))
    const linked = (got.record as { fields: Record<string, Array<{ id: string }>> }).fields.domain_sites!
    expect(linked.map(l => l.id)).toEqual([blog.id])

    const board = data(await callMcpTool(token, 'views_create', {
      org: org.slug, name: 'Servers by site', recordType: SERVER, layout: 'kanban', groupField: 'domain_sites'
    }))
    const read = data(await callMcpTool(token, 'views_get_board', { org: org.slug, view: (board.view as { id: string }).id }))
    const columns = read.columns as Array<{ key: string, cards: Array<{ id: string }> }>
    expect(columns.find(c => c.key === blog.id)?.cards.map(c => c.id)).toEqual([box.id])
  })
})
