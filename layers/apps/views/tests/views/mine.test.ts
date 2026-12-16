// A board's cards carry the viewer's part in them: whether the card is
// assigned to them, and the open tasks anywhere under it assigned to them.
import { describe, it, expect, afterEach } from 'vitest'
import { $fetch } from '@nuxt/test-utils/e2e'
import {
  getHostAdminDb,
  cleanupViewsTestData,
  createViewsOrgWith,
  addViewsMember,
  withOrgHeader
} from '../helpers'

const sql = getHostAdminDb()
afterEach(async () => { await cleanupViewsTestData(sql) })

type Opts = ReturnType<typeof withOrgHeader>

interface Mine {
  assigned: boolean
  count: number
  tasks: Array<{ id: string, name: string }>
}

interface Feed {
  mine?: true
  items: Array<{ id: string, name: string, mine?: Mine }>
}

async function createTask(opts: Opts, fields: Record<string, unknown>): Promise<{ id: string }> {
  return await $fetch<{ id: string }>('/api/records/entries/task', { method: 'POST', body: { fields, confirmShare: true }, ...opts })
}

async function boardOf(opts: Opts, recordId: string): Promise<Feed> {
  const view = await $fetch<{ tabs: Array<{ id: string }> }>(`/api/views/builtin.subtasks.${recordId}`, opts)
  return await $fetch<Feed>(`/api/views/builtin.subtasks.${recordId}/records`, { query: { tab: view.tabs[0]!.id }, ...opts })
}

describe('the viewer\'s tasks on a board', () => {
  it('counts the open tasks at every level under each card that are assigned to the viewer', async () => {
    const { org, user, auth } = await createViewsOrgWith(sql, ['member'])
    const me = withOrgHeader(auth, org.slug)
    const sam = await addViewsMember(sql, org.id)

    const root = await createTask(me, { name: 'test-views Root', assignee: [sam.user.id] })
    const project = await createTask(me, { name: 'test-views Project', parent: [root.id] })
    const api = await createTask(me, { name: 'test-views API', parent: [project.id], assignee: [user.id] })
    const auth1 = await createTask(me, { name: 'test-views Auth', parent: [api.id], assignee: [user.id] })
    await createTask(me, { name: 'test-views Docs', parent: [project.id], assignee: [user.id], status: 'done' })
    const other = await createTask(me, { name: 'test-views Other', parent: [project.id], assignee: [sam.user.id] })
    await createTask(me, { name: 'test-views Mine', parent: [root.id], assignee: [user.id] })

    const feed = await boardOf(me, root.id)
    expect(feed.mine).toBe(true)
    const byName = new Map(feed.items.map(i => [i.name, i]))
    expect(byName.get('test-views Project')!.mine).toEqual({
      assigned: false,
      count: 2,
      tasks: [{ id: api.id, name: 'test-views API' }, { id: auth1.id, name: 'test-views Auth' }]
    })
    expect(byName.get('test-views Mine')!.mine).toEqual({ assigned: true, count: 0, tasks: [] })

    // Each viewer sees their own.
    const samFeed = await boardOf(withOrgHeader(sam.auth, org.slug), root.id)
    const samProject = samFeed.items.find(i => i.name === 'test-views Project')!
    expect(samProject.mine).toEqual({ assigned: false, count: 1, tasks: [{ id: other.id, name: 'test-views Other' }] })
    expect(samFeed.items.find(i => i.name === 'test-views Mine')!.mine).toBeUndefined()
  })
})
