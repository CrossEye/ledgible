// The hosted console: a Cloudflare Worker serving the console's pages (as
// static assets) and its API, on one origin, writing the year to GitHub.
// tools/worker.mjs bundles an instance with this file: its configuration,
// pages and templates as text, its modules as code (a Worker may not load
// code at run time), and the console's pages as assets.
//
//   export default makeWorker(bundle)
//
// bundle: { instanceFiles, frameworkFiles, modules, help, people (names) }
//
// env (wrangler.jsonc vars, secrets and bindings):
//   REPO, BRANCH, YEAR_DIR     where the year folder is
//   SITE_URL                   the published site (GitHub Pages)
//   APP_ID, INSTALLATION_ID    the GitHub App; GITHUB_APP_KEY its key (secret)
//   GITHUB_TOKEN               instead of the App, for local testing only
//   GOOGLE_CLIENT_ID           the Google sign-in client
//   SIGN_IN                    who may sign in: { address: person's name },
//                              each name one in people.json
//   SESSION_KEY                signs session cookies (secret)
//   LOCAL_DEV                  '1' (in .dev.vars only): act as whoever the
//                              page says, as the local console does
//   LEDGIBLE                   a KV namespace: uploads waiting to be saved,
//                              and rendered previews
//   ASSETS                     the console's pages
//
// Everything but the static pages and sign-in itself needs a person: one
// signed in with Google, whose address is on SIGN_IN, or, in a local test,
// whoever the page says. Changes must come from the console's own pages
// (same origin), and the session cookie is SameSite=Strict.

import { consoleApi } from '../src/console/api.js'
import { store } from '../src/console/store.js'
import { appToken } from '../src/github-app.js'
import { githubFiles } from '../src/github-files.js'
import { cookieValue, googleKeys, personFor, readSession, SignInError, signSession, verifyGoogle } from '../src/signin.js'
import { consoleConfigWith, filesReader, loadInstanceWith, loadPagesWith, memoryReader } from '../src/load.js'
import { readGrid } from '../src/node/read-grid.js'
import { buildVariant } from '../src/site.js'

const MIME = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png', ico: 'image/x-icon', csv: 'text/csv', json: 'application/json', pdf: 'application/pdf', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
const mime = (p) => MIME[p.slice(p.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream'
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const UPLOAD_TTL = 60 * 60 // an hour to finish a form
const SESSION = 'ledgible_session'
const SESSION_HOURS = 8
const PREVIEW_TTL = 24 * 60 * 60

export const makeWorker = (bundle) => {
  const inst = memoryReader(bundle.instanceFiles)
  const fw = memoryReader(bundle.frameworkFiles)
  let cfg = null
  let token = null
  // What never changes once made (file contents, trees, commits), kept
  // while the isolate lives.
  const cache = { blobs: new Map(), trees: new Map(), commits: new Map() }
  const previews = new Map() // commit sha -> { error, files }, likewise

  const tokenFor = (env) => {
    if (env.GITHUB_TOKEN) return env.GITHUB_TOKEN
    token ??= appToken({ appId: env.APP_ID, installationId: env.INSTALLATION_ID, privateKey: env.GITHUB_APP_KEY })
    return token
  }
  // The newest run of the site's build (GitHub Actions), on a push to the
  // branch: what the console shows as "publishing", "live" or the error.
  const lastRun = async (env) => {
    const t = tokenFor(env)
    const res = await fetch(`https://api.github.com/repos/${env.REPO}/actions/runs?branch=${encodeURIComponent(env.BRANCH || 'main')}&event=push&per_page=1`, {
      headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'ledgible', authorization: `Bearer ${typeof t === 'function' ? await t() : t}` },
    })
    if (res.status === 403 || res.status === 404) throw new Error(`GitHub would not show the site's builds (${res.status}); the GitHub App needs "Actions: Read" on ${env.REPO}`)
    if (!res.ok) throw new Error(`GitHub Actions: ${res.status}`)
    const r = (await res.json()).workflow_runs?.[0]
    return r ? { status: r.status, conclusion: r.conclusion, url: r.html_url, at: r.created_at, sha: r.head_sha } : null
  }

  const yearFiles = (env) => githubFiles({ repo: env.REPO, branch: env.BRANCH || 'main', dir: env.YEAR_DIR ?? 'data', token: tokenFor(env), cache })

  // The preview of the year at its branch's head: every variant's pages,
  // rendered once per commit and kept (memory, then KV). Workbooks for table
  // downloads are left out of previews.
  const preview = async (env, files) => {
    const sha = await files.head()
    if (previews.has(sha)) return previews.get(sha)
    const kept = await env.LEDGIBLE.get(`preview:${sha}`, 'json')
    if (kept) { previews.set(sha, kept); return kept }
    let made
    try {
      const i = await loadInstanceWith({ fw, inst, year: filesReader(files), modules: bundle.modules })
      const out = {}
      for (const [variant, vc] of Object.entries(i.cats.variants)) {
        const pages = await loadPagesWith(inst, i.year.pages ?? 'pages', variant)
        const r = buildVariant({ ...i, variant, pages, published: false, today: today() })
        const root = (vc.path ?? '/').replace(/^\/+/, '')
        for (const f of r.files) out[`${root}${f.path}`] = f.text
      }
      made = { error: null, files: out }
    } catch (e) {
      const unknown = String(e.message ?? e).match(/^stage (\S+) is not known/)
      made = { error: unknown ? `The site's text refers to a version of the budget ("${unknown[1]}") that has not been entered yet.` : String(e.message ?? e), files: {} }
    }
    previews.set(sha, made)
    await env.LEDGIBLE.put(`preview:${sha}`, JSON.stringify(made), { expirationTtl: PREVIEW_TTL })
    return made
  }

  const today = () => new Date().toISOString().slice(0, 10)

  const kvUploads = (env) => ({
    get: (k) => env.LEDGIBLE.get(`upload:${k}`, 'json'),
    set: (k, v) => env.LEDGIBLE.put(`upload:${k}`, JSON.stringify(v), { expirationTtl: UPLOAD_TTL }),
    delete: (k) => env.LEDGIBLE.delete(`upload:${k}`),
  })

  const google = googleKeys()
  const listed = (name) => bundle.people.includes(name)
  const signInList = (env) => (typeof env.SIGN_IN === 'string' ? JSON.parse(env.SIGN_IN || '{}') : env.SIGN_IN ?? {})

  // Who is acting: the signed-in person, still on the sign-in list and in
  // people.json; in a local test, whoever the page says.
  const whoFor = async (request, env) => {
    if (env.LOCAL_DEV === '1') return decodeURIComponent(request.headers.get('x-ledgible-as') ?? '') || null
    const s = await readSession(cookieValue(request.headers.get('cookie'), SESSION), env.SESSION_KEY)
    if (!s) return null
    return personFor(s.email, signInList(env)) === s.name && listed(s.name) ? s.name : null
  }

  const cookie = (value, maxAge) => `${SESSION}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${maxAge}`
  const auth = {
    'GET /auth/config': async (request, env) => {
      const name = await whoFor(request, env)
      return json(200, { clientId: env.GOOGLE_CLIENT_ID ?? null, name, local: env.LOCAL_DEV === '1' })
    },
    'POST /auth/google': async (request, env) => {
      const { credential } = await request.json().catch(() => ({}))
      let claims
      try {
        claims = await verifyGoogle(credential, { clientId: env.GOOGLE_CLIENT_ID, keys: google })
      } catch (e) {
        if (e instanceof SignInError) return json(401, { problems: [`Sign-in failed: ${e.message}.`] })
        throw e
      }
      const name = personFor(claims.email, signInList(env))
      if (!name || !listed(name)) return json(403, { problems: [`${claims.email} is not on this console's list. Please ask the site administrator to add it.`] })
      const value = await signSession({ name, email: claims.email.toLowerCase() }, env.SESSION_KEY, { hours: SESSION_HOURS })
      return new Response(JSON.stringify({ name }), { headers: { 'content-type': 'application/json', 'set-cookie': cookie(value, SESSION_HOURS * 3600) } })
    },
    'POST /auth/signout': async () => new Response('{}', { headers: { 'content-type': 'application/json', 'set-cookie': cookie('', 0) } }),
    // Can the Worker reach the year? Says only that, for whoever looks
    // after the console; the reason goes to the Worker's log.
    'GET /auth/health': async (request, env) => {
      try {
        const head = await yearFiles(env).head()
        return json(200, { github: 'ok', commit: head.slice(0, 7) })
      } catch (e) {
        // The key's shape, never its content: which header, how long.
        const k = env.GITHUB_TOKEN ? null : String(env.GITHUB_APP_KEY ?? '')
        const shape = k === null ? 'using GITHUB_TOKEN' : `key: ${k.length} chars, ${k.split(/\r?\n/).length} lines, header ${JSON.stringify(k.match(/-----BEGIN [A-Z ]+-----/)?.[0] ?? null)}, footer ${JSON.stringify(k.match(/-----END [A-Z ]+-----/)?.[0] ?? null)}, literal backslash-n: ${k.includes('\\n')}`
        console.error(`health: ${e.message} (${shape})`)
        return json(503, { github: 'failed', status: e.status ?? null })
      }
    },
  }

  const servePreview = async (env, rel) => {
    const files = yearFiles(env)
    // Files uploaded to the year are linked as files/<name> in any variant.
    const up = rel.match(/(?:^|\/)files\/(.+)$/)
    if (up) {
      const b = await files.read(`files/${up[1]}`)
      return b ? new Response(b, { headers: { 'content-type': mime(up[1]) } }) : new Response('Not found', { status: 404 })
    }
    const p = await preview(env, files)
    if (p.error) return new Response(`The preview could not be built: ${p.error}`, { status: 500, headers: { 'content-type': 'text/plain; charset=utf-8' } })
    const path = !rel || rel.endsWith('/') ? `${rel}index.html` : rel.includes('.') ? rel : `${rel}/index.html`
    if (p.files[path] === undefined) return new Response('Not found', { status: 404 })
    return new Response(p.files[path], { headers: { 'content-type': mime(path) } })
  }

  return {
    async fetch (request, env, ctx) {
      const url = new URL(request.url)
      const path = decodeURIComponent(url.pathname)
      if (path.startsWith('/site/')) return Response.redirect(`${env.SITE_URL.replace(/\/$/, '')}/${path.slice(6).replace(/index\.html$/, '')}`, 302)
      // A change only from the console's own pages.
      if (request.method !== 'GET' && request.method !== 'HEAD') {
        const origin = request.headers.get('origin')
        if (origin && origin !== url.origin) return json(403, { problems: ['Requests must come from the console itself.'] })
      }
      const a = auth[`${request.method} ${path}`]
      if (a) return a(request, env)
      const isApi = path.startsWith('/api/')
      const isPreview = path.startsWith('/preview/')
      if (!isApi && !isPreview) return env.ASSETS.fetch(request)
      const who = await whoFor(request, env)
      if (!who) return json(401, { problems: ['Please sign in.'] })
      if (isPreview) return servePreview(env, path.slice(9))

      cfg ??= await consoleConfigWith(inst, readGrid)
      const files = yearFiles(env)
      const handle = consoleApi({
        year: store(files, cfg), files, cfg, uploads: kvUploads(env), help: async () => bundle.help, today, stamp: () => new Date().toISOString(), snapshots: true,
        site: {
          // The preview renders when first asked for, once per commit.
          rebuild: async () => null,
          error: async () => (await preview(env, yearFiles(env))).error,
          // Publishing is the commit itself: GitHub Actions builds the site.
          republish: async () => {},
          publish: async () => null,
          status: async () => ({ published: true, archived: [], url: env.SITE_URL }),
          // Not being able to see the builds is no reason to fail the page.
          publishing: () => lastRun(env).catch((e) => { console.error(`publishing: ${e.message}`); return { error: e.message } }),
        },
      })
      const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {}
      const r = await handle({ method: request.method, path, body, who })
      if (r?.status >= 500) console.error(`${request.method} ${path}: ${r.body?.problems?.join(' ')}`)
      return r ? json(r.status, r.body) : json(404, { problems: ['No such request.'] })
    },
  }
}
