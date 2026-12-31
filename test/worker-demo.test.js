import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { bundleWorker } from '../tools/worker.mjs'
import { makeWorker, officeHours } from '../worker/index.js'
import { fakeGitHub } from './fake-github.js'

// A demo deployment of the tiny instance: GitHub and the published site
// replaced by stand-ins behind a fetch of our own.
const tiny = join(import.meta.dirname, 'fixtures', 'tiny')
const ORIGIN = 'https://demo.example'
let out, worker, gh, env, realFetch

before(async () => {
  out = await mkdtemp(join(tmpdir(), 'ledgible-demo-'))
  await bundleWorker(tiny, { out, repo: 'body/demo', yearDir: 'data' })
  const files = {}
  for (const e of await readdir(join(tiny, 'data'), { recursive: true, withFileTypes: true })) {
    if (e.isFile()) files[`data/${relative(join(tiny, 'data'), join(e.parentPath, e.name)).replaceAll('\\', '/')}`] = await readFile(join(e.parentPath, e.name), 'utf8')
  }
  gh = fakeGitHub(files)
  gh.tag('demo-start')
  realFetch = globalThis.fetch
  globalThis.fetch = async (url, opts) => (String(url).startsWith('https://pages.example/')
    ? new Response(`<h1>published ${String(url).slice(22)}</h1>`, { headers: { 'content-type': 'text/html' } })
    : gh.fetch(String(url), opts))
  worker = makeWorker(await import(pathToFileURL(join(out, 'bundle.js')).href))
  const kv = new Map()
  env = {
    REPO: 'body/demo', BRANCH: 'main', YEAR_DIR: 'data', GITHUB_TOKEN: 't', SITE_URL: 'https://pages.example/',
    SESSION_KEY: 'test-secret', DEMO_KEY: 'demo-key', SIGN_IN: {},
    LEDGIBLE: { get: async (k, type) => (kv.has(k) ? (type === 'json' ? JSON.parse(kv.get(k)) : kv.get(k)) : null), put: async (k, v) => { kv.set(k, v) }, delete: async (k) => { kv.delete(k) } },
    ASSETS: { fetch: async () => new Response('asset') },
  }
})
after(async () => {
  globalThis.fetch = realFetch
  await rm(out, { recursive: true, force: true })
})

const call = (path, { method = 'GET', body, cookie, as } = {}) => worker.fetch(new Request(`${ORIGIN}${path}`, {
  method,
  headers: { origin: ORIGIN, ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...(as ? { 'x-ledgible-as': encodeURIComponent(as) } : {}) },
  body: body ? JSON.stringify(body) : undefined,
}), env, {})
const demoCookie = async () => {
  const r = await call('/auth/demo', { method: 'POST', body: { key: 'demo-key' } })
  assert.equal(r.status, 200)
  return r.headers.get('set-cookie').split(';')[0]
}

test('without the demo key, a pane\'s name counts for nothing', async () => {
  assert.equal((await call('/api/me', { as: 'Clerk' })).status, 401)
  assert.equal((await call('/api/demo/reset', { method: 'POST', body: {}, as: 'Clerk' })).status, 403)
  assert.equal((await call('/auth/demo', { method: 'POST', body: { key: 'wrong' } })).status, 403)
  const site = await call('/site/index.html')
  assert.equal(site.status, 302, 'the site is a redirect, as in any console')
})

test('with it, each pane acts as the person its address names', async () => {
  const cookie = await demoCookie()
  assert.equal((await (await call('/api/me', { cookie, as: 'Clerk' })).json()).name, 'Clerk')
  assert.equal((await (await call('/api/me', { cookie, as: 'Ann' })).json()).name, 'Ann')
  assert.equal((await (await call('/api/me', { cookie, as: 'Nobody' })).json()).name, null, 'only people in people.json')
  assert.equal((await call('/api/updates/prepare', { method: 'POST', body: {}, cookie, as: 'Nobody' })).status, 401)
  assert.equal((await (await call('/auth/config', { cookie })).json()).demo, true)
  assert.equal((await call('/preview/', { cookie })).status, 200, 'a preview needs no name')
  assert.equal((await call('/api/people', { cookie })).status, 200, 'nor does reading')
  assert.equal((await call('/api/updates/prepare', { method: 'POST', body: {}, cookie })).status, 401, 'but a change does')
  assert.match(await (await call('/site/changes/', { cookie })).text(), /published changes\//, 'the published site, passed through')
})

test('the demo clock: set by a commit that builds nothing, read by the console', async () => {
  const cookie = await demoCookie()
  const r = await call('/api/demo/today', { method: 'POST', body: { date: '2027-05-10' }, cookie, as: 'Clerk' })
  assert.deepEqual(await r.json(), { today: '2027-05-10' })
  assert.match(gh.log()[0], /^Set the demo's date to 2027-05-10 \[skip ci\]/)
  assert.equal(JSON.parse(gh.filesAt()['data/demo-today.json']).today, '2027-05-10')
  assert.equal((await (await call('/api/today', { cookie, as: 'Clerk' })).json()).today, '2027-05-10')
  const rec = await (await call('/api/events', { method: 'POST', cookie, as: 'Clerk', body: { type: 'cap', answers: { date: '2027-05-10', amount: '1900' } } })).json()
  assert.match(rec.event.recordedAt, /^2027-05-10T13:0\d:00\.000Z$/, '9 a.m. in Connecticut, the first minutes of the demo day')
  assert.equal((await call('/api/demo/today', { method: 'POST', body: { date: 'May 10' }, cookie, as: 'Clerk' })).status, 400)
})

test('reset: the branch back to demo-start, and the archive gone', async () => {
  const cookie = await demoCookie()
  gh.setBranch('archive', gh.head())
  assert.notEqual(gh.head(), null)
  const r = await call('/api/demo/reset', { method: 'POST', body: {}, cookie, as: 'Clerk' })
  assert.equal(r.status, 200)
  assert.deepEqual(gh.log(), ['Start'])
  assert.equal(gh.head('archive'), null)
  assert.equal(gh.filesAt()['data/demo-today.json'], undefined)
})

test('office hours: a minute of demo time for every ten seconds, up to 5:59 p.m.', () => {
  const setAt = '2027-01-15T12:00:00.000Z'
  assert.equal(officeHours({ today: '2027-01-15', setAt }, Date.parse(setAt) + 600_000), '2027-01-15T15:00:00.000Z', '10 a.m. EST')
  assert.equal(officeHours({ today: '2027-07-15', setAt }, Date.parse(setAt)), '2027-07-15T13:00:00.000Z', '9 a.m. EDT')
  assert.equal(officeHours({ today: '2027-01-15', setAt }, Date.parse(setAt) + 864e5), '2027-01-15T22:59:00.000Z', '5:59 p.m. at most')
})
