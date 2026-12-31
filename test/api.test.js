import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { consoleApi, memoryUploads } from '../src/console/api.js'
import { store } from '../src/console/store.js'
import { githubFiles } from '../src/github-files.js'
import { consoleConfig } from '../src/node/instance.js'
import { fakeGitHub } from './fake-github.js'

const tiny = join(import.meta.dirname, 'fixtures', 'tiny')
const filesUnder = async (dir) => {
  const out = {}
  for (const e of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (e.isFile()) out[`data/${relative(dir, join(e.parentPath, e.name)).replaceAll('\\', '/')}`] = await readFile(join(e.parentPath, e.name), 'utf8')
  }
  return out
}

// The console's API on the tiny instance's year in a fake GitHub, with a
// site that only notes what it was asked to do.
const setup = async (fetchHook) => {
  const gh = fakeGitHub(await filesUnder(join(tiny, 'data')))
  const fetch = fetchHook ? fetchHook(gh) : gh.fetch
  const files = githubFiles({ repo: 'body/site', dir: 'data', token: 't', fetch })
  const cfg = await consoleConfig(tiny)
  const did = []
  const site = {
    rebuild: async () => { did.push('rebuild'); return null },
    republish: async () => { did.push('republish') },
    publish: async (u) => { did.push(`publish ${u.id}`); return 'archived' },
    status: async () => ({ published: true, archived: [] }),
  }
  let n = 0
  const at = () => `2027-05-10T1${n++}:00:00Z`
  const handle = consoleApi({ year: store(files, cfg), files, cfg, uploads: memoryUploads(), site, help: async () => ({}), today: () => '2027-05-10', stamp: at })
  const post = (path, body, who) => handle({ method: 'POST', path, body, who })
  const events = () => JSON.parse(gh.filesAt()['data/events.json'] ?? '[]')
  return { gh, did, handle, post, events }
}
const cap = { type: 'cap', answers: { date: '2027-05-10', amount: '1900' } }

test('a change needs a person; a body\'s "by" is not one', async () => {
  const { post, gh } = await setup()
  const r = await post('/api/events', { ...cap, by: 'Clerk' }, null)
  assert.equal(r.status, 401)
  assert.equal(gh.log().length, 1)
})

test('a step recorded by a delegate is one commit naming both, not published', async () => {
  const { post, gh, did, events } = await setup()
  const r = await post('/api/events', cap, 'Aide')
  assert.equal(r.status, 200)
  assert.equal(r.body.event.for, 'Clerk')
  assert.equal(gh.log()[0], 'Record a step: Council sets a cap [skip ci]\n\nLedgible-By: Aide\nLedgible-For: Clerk\n')
  assert.equal(events().length, 1)
  assert.deepEqual(did, ['rebuild'])
})

test('the workflow is checked on the server', async () => {
  const { post, gh } = await setup()
  const r = await post('/api/events', cap, 'Ann')
  assert.equal(r.status, 400)
  assert.deepEqual(r.body.problems, ['Ann may not record events.'])
  assert.equal((await post('/api/import/read', { name: 'x.csv', b64: '' }, 'Ann')).status, 403)
  assert.equal((await post('/api/banner/remove', {}, 'Ann')).status, 403)
  assert.equal((await post('/api/documents/upload', { name: 'a.pdf', b64: 'eA==' }, 'Ann')).status, 403)
  assert.equal(gh.log().length, 1, 'nothing committed')
})

test('approval: prepare, two approvals, then a commit that publishes', async () => {
  const { post, gh, did, handle } = await setup()
  await post('/api/events', cap, 'Clerk')
  const p = await post('/api/updates/prepare', {}, 'Clerk')
  assert.equal(p.status, 200)
  assert.equal((await post('/api/updates/approve', { updateId: p.body.update.id }, 'Ann')).body.published, false)
  const two = await post('/api/updates/approve', { updateId: p.body.update.id }, 'Bob')
  assert.equal(two.body.published, true)
  assert.equal(two.body.archive, 'archived')
  assert.deepEqual(gh.log().map((m) => m.split('\n')[0]).slice(0, 3),
    ['Approve and publish an update', 'Approve an update [skip ci]', 'Prepare an update [skip ci]'])
  assert.deepEqual(did, ['rebuild', `publish ${p.body.update.id}`, 'rebuild'])
  // Reads see the year as committed.
  const u = await handle({ method: 'GET', path: '/api/updates' })
  assert.equal(u.body.open, null)
  assert.equal(u.body.history.length, 1)
})

test('a change someone else made meanwhile is retried from the start', async () => {
  let once = true
  const { post, events } = await setup((gh) => async (url, opts = {}) => {
    // Just before our first commit lands, someone records another event.
    if (once && opts.method === 'PATCH') {
      once = false
      const theirs = JSON.parse(gh.filesAt()['data/events.json'] ?? '[]')
      gh.push({ 'data/events.json': JSON.stringify([...theirs, { id: 'theirs', status: 'recorded', type: 'cap', date: '2027-05-09', answers: {} }]) })
    }
    return gh.fetch(url, opts)
  })
  const r = await post('/api/events', cap, 'Clerk')
  assert.equal(r.status, 200)
  assert.deepEqual(events().map((e) => e.id).sort(), ['theirs', r.body.event.id].sort())
})

test('reads need no commit and see the latest year', async () => {
  const { handle, gh, events } = await setup()
  const before = await handle({ method: 'GET', path: '/api/events' })
  assert.equal(before.body.events.length, 0)
  gh.push({ 'data/events.json': JSON.stringify([{ id: 'x', status: 'recorded', type: 'cap', date: '2027-05-09', answers: {} }]) })
  const after = await handle({ method: 'GET', path: '/api/events' })
  assert.equal(after.body.events.length, 1)
  assert.equal(events().length, 1)
  assert.equal((await handle({ method: 'GET', path: '/api/me', who: 'Ann' })).body.name, 'Ann')
  // A list stays a list.
  assert.ok(Array.isArray((await handle({ method: 'GET', path: '/api/calendar' })).body))
  assert.equal(await handle({ method: 'GET', path: '/api/nothing' }), null)
})

test('where snapshots are kept, a published update adds the next morning\'s, in the same commit', async () => {
  const gh = fakeGitHub(await filesUnder(join(tiny, 'data')))
  const files = githubFiles({ repo: 'body/site', dir: 'data', token: 't', fetch: gh.fetch })
  const cfg = await consoleConfig(tiny)
  const site = { rebuild: async () => null, republish: async () => {}, publish: async () => null, status: async () => ({ published: true, archived: [] }) }
  const handle = consoleApi({ year: store(files, cfg), files, cfg, uploads: memoryUploads(), site, help: async () => ({}), today: () => '2027-05-11', stamp: () => '2027-05-11T15:00:00Z', snapshots: true })
  const post = (path, body, who) => handle({ method: 'POST', path, body, who })
  await post('/api/events', cap, 'Clerk')
  const p = await post('/api/updates/prepare', {}, 'Clerk')
  await post('/api/updates/approve', { updateId: p.body.update.id }, 'Ann')
  const r = await post('/api/updates/approve', { updateId: p.body.update.id }, 'Bob')
  assert.equal(r.body.published, true)
  assert.match(r.body.commit, /^[0-9a-f]{40}$/)
  const snaps = JSON.parse(gh.filesAt()['data/year.json']).snapshots
  assert.deepEqual(snaps.at(-1), { at: '2027-05-12', title: 'Council sets a cap', text: 'The Council set a cap of $1,900, $25 less.' })
  assert.equal(gh.log()[0].split('\n')[0], 'Approve and publish an update')
})
