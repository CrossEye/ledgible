import { after, before, test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, relative } from 'node:path'
import { pathToFileURL } from 'node:url'
import { bundleWorker } from '../tools/worker.mjs'
import { makeWorker } from '../worker/index.js'
import { fakeGitHub } from './fake-github.js'

// The Worker, bundled from the tiny instance, with Google and GitHub
// replaced by stand-ins behind a fetch of our own.
const tiny = join(import.meta.dirname, 'fixtures', 'tiny')
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'g1', alg: 'RS256' }
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const idToken = (email, extra = {}) => {
  const t = Math.floor(Date.now() / 1000)
  const head = `${b64({ alg: 'RS256', kid: 'g1' })}.${b64({ iss: 'https://accounts.google.com', aud: 'client-1', email, email_verified: true, iat: t, exp: t + 3600, ...extra })}`
  return `${head}.${sign('sha256', Buffer.from(head), privateKey).toString('base64url')}`
}

let out, worker, gh, env, realFetch
const ORIGIN = 'https://console.example'
before(async () => {
  out = await mkdtemp(join(tmpdir(), 'ledgible-worker-'))
  await bundleWorker(tiny, { out, repo: 'body/site', yearDir: 'data' })
  const files = {}
  for (const e of await readdir(join(tiny, 'data'), { recursive: true, withFileTypes: true })) {
    if (e.isFile()) files[`data/${relative(join(tiny, 'data'), join(e.parentPath, e.name)).replaceAll('\\', '/')}`] = await readFile(join(e.parentPath, e.name), 'utf8')
  }
  gh = fakeGitHub(files)
  realFetch = globalThis.fetch
  globalThis.fetch = async (url, opts) => (String(url).startsWith('https://www.googleapis.com/')
    ? new Response(JSON.stringify({ keys: [jwk] }), { headers: { 'cache-control': 'max-age=600' } })
    : gh.fetch(String(url), opts))
  worker = makeWorker(await import(pathToFileURL(join(out, 'bundle.js')).href))
  const kv = new Map()
  env = {
    REPO: 'body/site', BRANCH: 'main', YEAR_DIR: 'data', GITHUB_TOKEN: 't', SITE_URL: 'https://example.org/',
    GOOGLE_CLIENT_ID: 'client-1', SESSION_KEY: 'test-secret',
    SIGN_IN: { 'clerk@example.org': 'Clerk', 'Ann@Example.org': 'Ann', 'ghost@example.org': 'Ghost' },
    LEDGIBLE: { get: async (k, type) => (kv.has(k) ? (type === 'json' ? JSON.parse(kv.get(k)) : kv.get(k)) : null), put: async (k, v) => { kv.set(k, v) }, delete: async (k) => { kv.delete(k) } },
    ASSETS: { fetch: async () => new Response('asset') },
  }
})
after(async () => {
  globalThis.fetch = realFetch
  await rm(out, { recursive: true, force: true })
})

const call = (path, { method = 'GET', body, cookie, headers = {} } = {}) => worker.fetch(new Request(`${ORIGIN}${path}`, {
  method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined,
}), env, {})
const signInAs = async (email) => {
  const r = await call('/auth/google', { method: 'POST', body: { credential: idToken(email) }, headers: { origin: ORIGIN } })
  return { r, cookie: (r.headers.get('set-cookie') ?? '').split(';')[0] }
}

test('without a session, only the static pages and sign-in answer', async () => {
  assert.equal(await (await call('/')).text(), 'asset')
  assert.equal((await call('/api/events')).status, 401)
  assert.equal((await call('/preview/')).status, 401)
  const c = await (await call('/auth/config')).json()
  assert.deepEqual(c, { clientId: 'client-1', name: null, local: false, demo: false })
})

test('a listed address signs in as its person, with a strict cookie', async () => {
  const { r, cookie } = await signInAs('CLERK@example.org')
  assert.equal(r.status, 200)
  assert.match(r.headers.get('set-cookie'), /HttpOnly; Secure; SameSite=Strict; Max-Age=28800/)
  assert.equal((await (await call('/auth/config', { cookie })).json()).name, 'Clerk')
  assert.equal((await (await call('/api/me', { cookie })).json()).name, 'Clerk')
})

test('an address not on the list, or naming no one in people.json, is refused', async () => {
  for (const email of ['carol@example.org', 'ghost@example.org']) {
    const { r, cookie } = await signInAs(email)
    assert.equal(r.status, 403)
    assert.equal(cookie, '')
  }
  const bad = await call('/auth/google', { method: 'POST', body: { credential: idToken('clerk@example.org', { aud: 'someone-else' }) } })
  assert.equal(bad.status, 401)
})

test('the person acting is the one signed in, whatever the page says', async () => {
  const { cookie } = await signInAs('clerk@example.org')
  const r = await call('/api/events', { method: 'POST', cookie, headers: { origin: ORIGIN, 'x-ledgible-as': 'Ann' },
    body: { type: 'cap', answers: { date: '2026-12-29', amount: '1900' }, by: 'Ann' } })
  assert.equal(r.status, 200)
  assert.equal((await r.json()).event.by, 'Clerk')
  assert.match(gh.log()[0], /Ledgible-By: Clerk/)
})

test('changes from another site, and forged sessions, are refused', async () => {
  const { cookie } = await signInAs('clerk@example.org')
  const r = await call('/api/updates/prepare', { method: 'POST', cookie, headers: { origin: 'https://evil.example' }, body: {} })
  assert.equal(r.status, 403)
  const [name, value] = cookie.split('=')
  const [body, sig] = value.split('.')
  const forged = `${name}=${Buffer.from(JSON.stringify({ name: 'Ann', email: 'ann@example.org', exp: 9999999999 })).toString('base64url')}.${sig}`
  assert.equal((await call('/api/me', { cookie: forged })).status, 401)
  assert.equal((await call('/api/me', { cookie: `${name}=${body}.` })).status, 401)
  // Taken off the list: the session no longer counts.
  const was = env.SIGN_IN
  env.SIGN_IN = { 'ann@example.org': 'Ann' }
  assert.equal((await call('/api/me', { cookie })).status, 401)
  env.SIGN_IN = was
})

test('signing out clears the cookie', async () => {
  const r = await call('/auth/signout', { method: 'POST', headers: { origin: ORIGIN } })
  assert.match(r.headers.get('set-cookie'), /ledgible_session=; .*Max-Age=0/)
})
