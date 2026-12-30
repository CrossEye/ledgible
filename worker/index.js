// The hosted console: a Cloudflare Worker serving the console's pages (as
// static assets) and its API, on one origin, writing the year to GitHub.
// tools/worker.mjs bundles an instance with this file: its configuration,
// pages and templates as text, its modules as code (a Worker may not load
// code at run time), and the console's pages as assets.
//
//   export default makeWorker(bundle)
//
// bundle: { instanceFiles, frameworkFiles, modules, help }
//
// env (wrangler.jsonc vars, secrets and bindings):
//   REPO, BRANCH, YEAR_DIR     where the year folder is
//   SITE_URL                   the published site (GitHub Pages)
//   APP_ID, INSTALLATION_ID    the GitHub App; GITHUB_APP_KEY its key (secret)
//   GITHUB_TOKEN               instead of the App, for local testing only
//   LOCAL_DEV                  '1' (in .dev.vars only): act as whoever the
//                              page says, as the local console does
//   LEDGIBLE                   a KV namespace: uploads waiting to be saved,
//                              and rendered previews
//   ASSETS                     the console's pages
//
// Until sign-in (Phase 7, step 4), a deployed Worker refuses every request
// but its static pages.

import { consoleApi } from '../src/console/api.js'
import { store } from '../src/console/store.js'
import { appToken } from '../src/github-app.js'
import { githubFiles } from '../src/github-files.js'
import { consoleConfigWith, filesReader, loadInstanceWith, loadPagesWith, memoryReader } from '../src/load.js'
import { readGrid } from '../src/node/read-grid.js'
import { buildVariant } from '../src/site.js'

const MIME = { html: 'text/html; charset=utf-8', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml', png: 'image/png', ico: 'image/x-icon', csv: 'text/csv', json: 'application/json', pdf: 'application/pdf', xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
const mime = (p) => MIME[p.slice(p.lastIndexOf('.') + 1).toLowerCase()] ?? 'application/octet-stream'
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const UPLOAD_TTL = 60 * 60 // an hour to finish a form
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

  // Who is acting. Sign-in comes in step 4; until then only a local test
  // (wrangler dev, LOCAL_DEV in .dev.vars) may act, as the page says.
  const whoFor = (request, env) => {
    if (env.LOCAL_DEV === '1') return decodeURIComponent(request.headers.get('x-ledgible-as') ?? '') || null
    return null
  }
  const signedIn = (env) => env.LOCAL_DEV === '1'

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
      const isApi = path.startsWith('/api/')
      const isPreview = path.startsWith('/preview/')
      if (!isApi && !isPreview) return env.ASSETS.fetch(request)
      if (!signedIn(env)) return json(401, { problems: ['Please sign in.'] })
      if (isPreview) return servePreview(env, path.slice(9))

      cfg ??= await consoleConfigWith(inst, readGrid)
      const files = yearFiles(env)
      const handle = consoleApi({
        year: store(files, cfg), files, cfg, uploads: kvUploads(env), help: async () => bundle.help, today, stamp: () => new Date().toISOString(),
        site: {
          // The preview renders when first asked for, once per commit.
          rebuild: async () => null,
          error: async () => (await preview(env, yearFiles(env))).error,
          // Publishing is the commit itself: GitHub Actions builds the site.
          republish: async () => {},
          publish: async () => null,
          status: async () => ({ published: true, archived: [], url: env.SITE_URL }),
        },
      })
      const body = request.method === 'POST' ? await request.json().catch(() => ({})) : {}
      const r = await handle({ method: request.method, path, body, who: whoFor(request, env) })
      return r ? json(r.status, r.body) : json(404, { problems: ['No such request.'] })
    },
  }
}
