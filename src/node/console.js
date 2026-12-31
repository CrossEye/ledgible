#!/usr/bin/env node
// The budget console, local version (no sign-in: it acts as whoever its
// page says): record an event, see the banner it would post, post it,
// prepare and approve updates, and preview the site. The requests are
// handled by console/api.js (shared with the hosted console), the work on
// the year folder by console/store.js; this file is the local web side.
//
//   node <ledgible>/src/node/console.js [instance] [--data work/practice]
//        [--port 8760] [--open] [--demo demo/2025-26.json]
//
// Paths are relative to the instance. --data is the year folder it works
// on; if it does not exist it is copied from data/ (or the demo's start),
// so practice never touches the real year. The preview is built into
// work/preview and served at /preview/; the published site (a stand-in for
// the host until Phase 7) into work/published, with a frozen copy at each
// publish in work/published-archive.
//
// --demo enables the demo page's "Reset to an empty year" button and the
// "Today" control: the presenter sets the date the console treats as today.
//
// The console's pages are the framework's console/ folder; an instance's
// console/ folder may add or replace files (help.md, demo.html, app.css).

import { createServer } from 'node:http'
import { access, cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { dirname, extname, join, normalize, resolve } from 'node:path'
import { exec } from 'node:child_process'
import { marked } from 'marked'
import { consoleApi, memoryUploads } from '../console/api.js'
import { store } from '../console/store.js'
import { build } from './build.js'
import { localFolder } from './files.js'
import { consoleConfig } from './instance.js'
import { FRAMEWORK } from './load.js'
import { isMain } from './main.js'
import { manualText } from './manual.js'

const exists = (p) => access(p).then(() => true, () => false)

// The manual: markdown as a page. A heading ending in {#id} gets that id,
// for links from the console's help buttons.
export const manual = (md, site) => {
  const html = marked.parse(md)
    .replace(/<(h[1-6])>(.*?)\s*(?:#+\s*)?\{#([\w-]+)\}<\/h[1-6]>/g, '<$1 id="$3">$2</$1>')
  const toc = [...html.matchAll(/<h2 id="([\w-]+)">(.*?)<\/h2>/g)].map(([, id, t]) => `<li><a href="#${id}">${t}</a></li>`).join('')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Manual | Budget console | ${site.name}</title>
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="stylesheet" href="app.css">
</head>
<body>
<header class="top"><div class="wrap"><h1>Budget console: manual</h1><a class="back" href="/">Back to the console</a></div></header>
<main class="wrap manual-page">
<nav class="toc" aria-label="Contents"><ul>${toc}</ul></nav>
${html.replace(/<h1>.*?<\/h1>/, '')}
</main>
</body>
</html>
`
}

export const startConsole = async (instance, { data, port = 8760, open = false, demo = null } = {}) => {
  const DATA = resolve(instance, data ?? 'work/practice')
  const PREVIEW = resolve(instance, 'work/preview')
  const PUBLISHED = resolve(instance, 'work/published')
  const ARCHIVE = `${PUBLISHED}-archive`
  const DEMO = demo
  const cfg = await consoleConfig(instance)
  const UIS = [join(instance, 'console'), join(FRAMEWORK, 'console')]

  if (!(await exists(DATA))) {
    await mkdir(dirname(DATA), { recursive: true })
    const start = DEMO ? resolve(instance, JSON.parse(await readFile(resolve(instance, DEMO), 'utf8')).start) : join(instance, 'data')
    await cp(start, DATA, { recursive: true })
    console.log(`Started a practice copy of the year in ${DATA}`)
  }
  const files = localFolder(DATA)
  const year = store(files, cfg)

  // Today: the real date, or in a demo the date the presenter sets. Steps,
  // approvals and banners are stamped with it, and the site is built as of it.
  const TODAY_FILE = join(DATA, 'demo-today.json')
  let demoToday = DEMO ? JSON.parse(await readFile(TODAY_FILE, 'utf8').catch(() => 'null'))?.today ?? null : null
  const today = () => demoToday ?? new Date().toISOString().slice(0, 10)
  // In a demo the clock keeps office hours on the demo date: 9:00 a.m. when
  // the date is set, a minute for every real ten seconds, until 5:59 p.m.
  let dayStarted = Date.now()
  const pad = (n) => String(n).padStart(2, '0')
  const stamp = () => {
    if (!demoToday) return new Date().toISOString()
    const minutes = Math.min(9 * 60 + Math.floor((Date.now() - dayStarted) / 10000), 17 * 60 + 59)
    const off = -new Date(`${demoToday}T12:00:00`).getTimezoneOffset()
    const zone = `${off < 0 ? '-' : '+'}${pad(Math.floor(Math.abs(off) / 60))}:${pad(Math.abs(off) % 60)}`
    return new Date(`${demoToday}T${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}:00${zone}`).toISOString()
  }

  // The site's side, on disk: the preview in work/preview, the published
  // site in work/published, a frozen copy at each publish in
  // work/published-archive. A preview that fails is reported, not thrown:
  // the console stays usable, and the person sees what went wrong.
  const buildPublished = () => build(instance, { data: DATA, out: PUBLISHED, published: true, today: today() })
  const site = {
    rebuild: async () => {
      try {
        await build(instance, { data: DATA, out: PREVIEW, today: today() })
        return null
      } catch (e) {
        const unknown = String(e.message ?? e).match(/^stage (\S+) is not known/)
        const error = unknown
          ? `The site's text refers to a version of the budget ("${unknown[1]}") that has not been entered yet.`
          : String(e.message ?? e)
        console.error(`Preview not built: ${error}`)
        return error
      }
    },
    // The published site as it stands (approved steps, current banner).
    republish: () => buildPublished().catch((e) => console.error(`Published site not built: ${e.message}`)),
    // From approved events only, keeping a copy.
    publish: async (update) => {
      await buildPublished()
      const name = update.approvedAt.replace(/[:.]/g, '-').slice(0, 16)
      await cp(PUBLISHED, join(ARCHIVE, name), { recursive: true })
      return name
    },
    status: async () => ({ archived: await readdir(ARCHIVE).catch(() => []), published: await exists(join(PUBLISHED, 'index.html')) }),
  }

  // The help buttons' texts: the framework's, the instance's console
  // texts, and each type's and question's help from events.json.
  const help = async () => {
    const base = JSON.parse(await readFile(join(FRAMEWORK, 'console', 'help.json'), 'utf8'))
    const own = await readFile(join(instance, 'console', 'help.json'), 'utf8').then(JSON.parse, () => ({}))
    const types = Object.fromEntries(Object.entries(cfg.types).filter(([, t]) => t.help).map(([id, t]) => [`type:${id}`, t.help]))
    const questions = Object.fromEntries(Object.entries(cfg.eventsConfig.questionHelp ?? {}).map(([k, v]) => [`q:${k}`, v]))
    return { ...base, ...types, ...questions, ...own }
  }

  const uploads = memoryUploads()
  const api = consoleApi({ year, files, cfg, uploads, site, help, today, stamp })

  // The demo's own routes: its date, and starting over.
  const demoRoutes = {
    'GET /api/demo': async () => (DEMO ? { enabled: true, today: today() } : { status: 404, enabled: false }),
    'GET /api/today': async () => ({ today: today(), demo: !!DEMO }),
    'POST /api/today': async ({ date }) => {
      if (!DEMO) return { status: 404, problems: ['Only a demo can set the date.'] }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) return { status: 400, problems: ['Not a date.'] }
      demoToday = date
      dayStarted = Date.now()
      await writeFile(TODAY_FILE, JSON.stringify({ today: date }))
      await api.rebuild()
      await site.republish()
      return { today: date }
    },
    'POST /api/demo/reset': async () => {
      if (!DEMO) return { status: 404, problems: ['The console was not started for a demo.'] }
      const script = JSON.parse(await readFile(resolve(instance, DEMO), 'utf8'))
      await rm(DATA, { recursive: true, force: true })
      await rm(PUBLISHED, { recursive: true, force: true })
      await rm(ARCHIVE, { recursive: true, force: true })
      await cp(resolve(instance, script.start), DATA, { recursive: true })
      uploads.clear()
      demoToday = script.scenes[0].date
      await writeFile(TODAY_FILE, JSON.stringify({ today: demoToday }))
      await api.rebuild()
      await buildPublished()
      return { reset: true }
    },
  }

  const body = (req) => new Promise((ok, fail) => {
    let s = ''
    req.on('data', (c) => { s += c })
    req.on('end', () => { try { ok(s ? JSON.parse(s) : {}) } catch (e) { fail(e) } })
  })
  const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.ico': 'image/x-icon', '.csv': 'text/csv', '.svg': 'image/svg+xml', '.pdf': 'application/pdf', '.json': 'application/json' }
  // A file under dir; a folder means its index.html (clean URLs).
  const sendFile = async (res, dir, rel) => {
    let file = normalize(join(dir, rel))
    if (!file.startsWith(dir)) { res.writeHead(404).end('Not found'); return }
    if (!extname(file) || rel.endsWith('/')) file = join(file, 'index.html')
    if (!(await exists(file))) { res.writeHead(404).end('Not found'); return }
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' })
    res.end(await readFile(file))
  }
  // A console page: the instance's file, else the framework's.
  const sendUi = async (res, rel) => {
    for (const dir of UIS) {
      const file = normalize(join(dir, rel))
      if (file.startsWith(dir) && (await exists(file))) {
        const text = await readFile(file)
        res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' })
        return res.end(rel === 'index.html' || rel === 'privacy.html'
          ? text.toString('utf8').replace(/\{\{site\.name\}\}/g, cfg.site.name).replace(/\{\{contact\}\}/g, 'the site administrator')
          : text)
      }
    }
    res.writeHead(404).end('Not found')
  }
  const json = (res, status, v) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(v))

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost')
      const key = `${req.method} ${url.pathname}`
      if (demoRoutes[key]) {
        const result = await demoRoutes[key](req.method === 'POST' ? await body(req) : {})
        return json(res, result.status ?? 200, result)
      }
      if (url.pathname.startsWith('/api/')) {
        // Locally, the console acts as whoever its page says (no sign-in).
        const who = decodeURIComponent(req.headers['x-ledgible-as'] ?? '') || null
        const r = await api({ method: req.method, path: url.pathname, body: req.method === 'POST' ? await body(req) : {}, who })
        return r ? json(res, r.status, r.body) : json(res, 404, { problems: ['No such request.'] })
      }
      if (url.pathname === '/help.html') {
        res.writeHead(200, { 'content-type': MIME['.html'] })
        return res.end(manual(await manualText(instance, cfg), cfg.site))
      }
      const path = decodeURIComponent(url.pathname)
      if (path.startsWith('/preview/')) return sendFile(res, PREVIEW, path.slice(9))
      if (path.startsWith('/site/')) return sendFile(res, PUBLISHED, path.slice(6))
      if (path.startsWith('/archive/')) return sendFile(res, ARCHIVE, path.slice(9))
      return sendUi(res, path === '/' ? 'index.html' : path.slice(1))
    } catch (e) {
      json(res, 500, { problems: [String(e.message ?? e)] })
    }
  })

  await api.rebuild()
  if (!(await exists(join(PUBLISHED, 'index.html')))) await site.republish()
  await new Promise((ok) => server.listen(port, ok))
  const url = `http://localhost:${port}/`
  console.log(`Budget console: ${url}  (data: ${DATA})`)
  if (open) exec(process.platform === 'win32' ? `start "" "${url}"` : `open "${url}"`)
  return { server, url }
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args.splice(i, 2)[1] : undefined }
  const data = flag('--data'), port = Number(flag('--port') ?? 8760), demo = flag('--demo')
  const open = args.includes('--open') && !!args.splice(args.indexOf('--open'), 1)
  await startConsole(resolve(args[0] ?? '.'), { data, port, open, demo })
}
