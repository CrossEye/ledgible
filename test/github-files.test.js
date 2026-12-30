import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { join, relative } from 'node:path'
import { commitMessage, githubFiles } from '../src/github-files.js'
import { consoleConfig } from '../src/node/instance.js'
import { store } from '../src/console/store.js'
import { fakeGitHub } from './fake-github.js'

const open = (gh, opts = {}) => githubFiles({ repo: 'body/site', dir: 'data/2027-28', token: 'tok', fetch: gh.fetch, ...opts })

test('commit messages carry who acted, and for whom', () => {
  assert.equal(commitMessage({ message: 'Record a step', by: 'Ann' }), 'Record a step\n\nLedgible-By: Ann\n')
  assert.equal(commitMessage({ message: 'Record a step', by: 'Aide', for: 'Clerk', skipCi: true }),
    'Record a step [skip ci]\n\nLedgible-By: Aide\nLedgible-For: Clerk\n')
  assert.equal(commitMessage({ message: 'Approve', by: 'Ann', for: 'Ann' }), 'Approve\n\nLedgible-By: Ann\n')
})

test('reads come from the year folder; writes wait for one commit', async () => {
  const gh = fakeGitHub({ 'data/2027-28/year.json': '{"a":1}', 'data/2027-28/files/x.pdf': 'pdf', 'README.md': 'hi' })
  const f = open(gh)
  assert.equal((await f.read('year.json')).toString('utf8'), '{"a":1}')
  assert.equal(await f.read('missing.json'), null)
  assert.deepEqual(await f.list(), ['files', 'year.json'])
  assert.deepEqual(await f.list('files'), ['x.pdf'])

  await f.write('events.json', '[]\n')
  await f.write('files/y.bin', new Uint8Array([0, 255, 7]))
  await f.remove('files/x.pdf')
  assert.equal((await f.read('events.json')).toString('utf8'), '[]\n')
  assert.equal(await f.read('files/x.pdf'), null)
  assert.deepEqual(await f.list('files'), ['y.bin'])
  assert.equal(gh.log().length, 1, 'nothing sent before commit')

  const sha = await f.commit({ message: 'Record a step', by: 'Ann', skipCi: true })
  assert.match(sha, /^[0-9a-f]{40}$/)
  assert.deepEqual(gh.log(), ['Record a step [skip ci]\n\nLedgible-By: Ann\n', 'Start'])
  const now = gh.filesAt()
  assert.equal(now['data/2027-28/events.json'], '[]\n')
  assert.equal(now['data/2027-28/files/x.pdf'], undefined)
  assert.equal(now['README.md'], 'hi')
  assert.deepEqual([...(await f.read('files/y.bin'))], [0, 255, 7])
  assert.equal(await f.commit({ message: 'Nothing' }), null, 'no commit when nothing was written')
  assert.equal(gh.log().length, 2)
  assert.ok(gh.calls.every((c) => c.auth === 'Bearer tok'))
})

test('a token may be a function, asked each time', async () => {
  const gh = fakeGitHub({ 'year.json': '{}' })
  let n = 0
  const f = open(gh, { dir: '', token: async () => `t${++n}` })
  await f.read('year.json')
  assert.deepEqual(gh.calls.map((c) => c.auth), ['Bearer t1', 'Bearer t2', 'Bearer t3', 'Bearer t4'])
})

test('a change elsewhere in the repository does not stop a commit', async () => {
  const gh = fakeGitHub({ 'data/2027-28/events.json': '[]', 'README.md': 'hi' })
  const f = open(gh)
  await f.read('events.json')
  await f.write('events.json', '[1]')
  gh.push({ 'README.md': 'changed' })
  await f.commit({ message: 'Record', by: 'Ann' })
  assert.deepEqual(gh.filesAt(), { 'data/2027-28/events.json': '[1]', 'README.md': 'changed' })
  assert.equal(gh.log().length, 3)
})

test('a change to a file the operation read is a conflict; running it again works', async () => {
  const gh = fakeGitHub({ 'data/2027-28/events.json': '[]', 'data/2027-28/updates.json': '[]' })
  const f = open(gh)
  // Read updates, write events: someone else changes updates meanwhile.
  await f.read('updates.json')
  await f.write('events.json', '[1]')
  gh.push({ 'data/2027-28/updates.json': '["theirs"]' })
  await assert.rejects(f.commit({ message: 'Record', by: 'Ann' }), (e) => e.code === 'conflict' && e.status === 409)
  assert.equal(gh.filesAt()['data/2027-28/events.json'], '[]', 'nothing of ours was sent')
  // Run again from the new head.
  assert.equal((await f.read('updates.json')).toString('utf8'), '["theirs"]')
  await f.write('events.json', '[1]')
  await f.commit({ message: 'Record', by: 'Ann' })
  assert.equal(gh.filesAt()['data/2027-28/events.json'], '[1]')
})

test('discard drops what was written', async () => {
  const gh = fakeGitHub({ 'year.json': '{}' })
  const f = open(gh, { dir: '' })
  await f.write('year.json', '{"x":1}')
  f.discard()
  assert.equal((await f.read('year.json')).toString('utf8'), '{}')
  assert.equal(await f.commit({ message: 'Nothing' }), null)
})

// The console's store, over the fake GitHub, on the tiny instance's year.
const tiny = join(import.meta.dirname, 'fixtures', 'tiny')
const filesUnder = async (dir) => {
  const out = {}
  for (const e of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (e.isFile()) out[`data/${relative(dir, join(e.parentPath, e.name)).replaceAll('\\', '/')}`] = await readFile(join(e.parentPath, e.name), 'utf8')
  }
  return out
}

test('the store records and approves a step over GitHub, one commit per operation', async () => {
  const gh = fakeGitHub(await filesUnder(join(tiny, 'data')))
  const files = open(gh, { dir: 'data' })
  const year = store(files, await consoleConfig(tiny))
  const r = await year.record({ type: 'cap', answers: { date: '2027-05-10', amount: '1900' }, by: 'Aide', at: '2027-05-10T20:00:00Z' })
  await files.commit({ message: 'Record a step', by: 'Aide', for: r.event.for, skipCi: true })
  const p = await year.prepare({ by: 'Aide', at: '2027-05-11T09:00:00Z' })
  await files.commit({ message: 'Prepare an update', by: 'Aide', skipCi: true })
  await year.approve({ updateId: p.update.id, by: 'Ann', at: '2027-05-11T10:00:00Z' })
  await files.commit({ message: 'Approve an update', by: 'Ann', skipCi: true })
  const two = await year.approve({ updateId: p.update.id, by: 'Bob', at: '2027-05-11T11:00:00Z' })
  await files.commit({ message: 'Approve an update', by: 'Bob' })
  assert.equal(two.published, true)
  assert.deepEqual(gh.log().map((m) => m.split('\n')[0]),
    ['Approve an update', 'Approve an update [skip ci]', 'Prepare an update [skip ci]', 'Record a step [skip ci]', 'Start'])
  assert.match(gh.log()[3], /Ledgible-By: Aide\nLedgible-For: Clerk/)
  const events = JSON.parse(gh.filesAt()['data/events.json'])
  assert.equal(events[0].status, 'published')
})
