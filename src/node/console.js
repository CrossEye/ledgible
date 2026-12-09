#!/usr/bin/env node
// The budget console, local version (no sign-in yet; Phase 7): record an
// event, see the banner it would post, post it, prepare and approve updates,
// and preview the site. The work on the year folder is in console/store.js;
// this file is the web side.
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
import { guessMapping } from '../import.js'
import { gridTable, sumFindings, validateTable } from '../tables.js'
import { headerKey, pendingEvents, wordingWarnings } from '../console/store.js'
import { may } from '../workflow.js'
import { accountTest } from '../year.js'
import { build } from './build.js'
import { consoleConfig, openYear } from './instance.js'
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
  const isAccount = accountTest(cfg.ledger)
  const UIS = [join(instance, 'console'), join(FRAMEWORK, 'console')]

  if (!(await exists(DATA))) {
    await mkdir(dirname(DATA), { recursive: true })
    const start = DEMO ? resolve(instance, JSON.parse(await readFile(resolve(instance, DEMO), 'utf8')).start) : join(instance, 'data')
    await cp(start, DATA, { recursive: true })
    console.log(`Started a practice copy of the year in ${DATA}`)
  }
  const year = await openYear(instance, DATA, cfg)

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

  // Uploaded spreadsheets, kept in memory until saved: id -> { name, grid }.
  const uploads = new Map()
  const withGrid = (upload) => {
    if (!upload?.uploadId || !uploads.has(upload.uploadId)) return null
    const u = uploads.get(upload.uploadId)
    // A table's id and title as the person gave them in the form.
    return u.table ? { ...upload, table: { ...u.table, ...(upload.id ? { id: upload.id } : {}), ...(upload.title ? { title: upload.title } : {}) } } : { ...upload, ...u }
  }

  // Rebuild the preview. A failure is kept and shown, not thrown: the
  // console stays usable, and the person sees what went wrong.
  let buildError = null
  const rebuild = async () => {
    try {
      await build(instance, { data: DATA, out: PREVIEW, today: today() })
      buildError = null
    } catch (e) {
      const unknown = String(e.message ?? e).match(/^stage (\S+) is not known/)
      buildError = unknown
        ? `The site's text refers to a version of the budget ("${unknown[1]}") that has not been entered yet.`
        : String(e.message ?? e)
      console.error(`Preview not built: ${buildError}`)
    }
  }
  const buildPublished = () => build(instance, { data: DATA, out: PUBLISHED, published: true, today: today() })
  // Rebuild the published site as it stands (approved steps, current banner).
  const republish = () => buildPublished().catch((e) => console.error(`Published site not built: ${e.message}`))
  // Build the published site from approved events only, and keep a copy.
  const publish = async (update) => {
    await buildPublished()
    const name = update.approvedAt.replace(/[:.]/g, '-').slice(0, 16)
    await cp(PUBLISHED, join(ARCHIVE, name), { recursive: true })
    return name
  }

  // Event types without their functions, for the form; the stage
  // question's options are the year's stages.
  const publicTypes = async () => {
    const y = await year.readYear()
    const stages = y.stages.filter((s) => !s.history).map((s) => [s.id, s.label])
    return Object.fromEntries(Object.entries(cfg.types).map(([id, t]) => [id, { label: t.label, kind: t.kind, upload: t.upload ?? false, noBanner: !!t.noBanner,
      // With no versions yet, there is nothing to tie a document to.
      questions: t.questions.filter((q) => q.kind !== 'stage' || stages.length).map((q) => (q.kind === 'stage' ? { ...q, kind: 'choice', options: stages } : q)) }]))
  }

  // The help buttons' texts: the framework's, the instance's console
  // texts, and each type's and question's help from events.json.
  const helpTexts = async () => {
    const base = JSON.parse(await readFile(join(FRAMEWORK, 'console', 'help.json'), 'utf8'))
    const own = await readFile(join(instance, 'console', 'help.json'), 'utf8').then(JSON.parse, () => ({}))
    const types = Object.fromEntries(Object.entries(cfg.types).filter(([, t]) => t.help).map(([id, t]) => [`type:${id}`, t.help]))
    const questions = Object.fromEntries(Object.entries(cfg.eventsConfig.questionHelp ?? {}).map(([k, v]) => [`q:${k}`, v]))
    return { ...base, ...types, ...questions, ...own }
  }

  // What each person may do today.
  const people = () => ({
    people: cfg.people.people.map((p) => ({ name: p.name, title: p.title,
      may: Object.fromEntries(['record', 'prepare', 'wording', 'banner', 'correct'].map((a) => [a, may(cfg.workflow, cfg.people, p.name, a, today()).ok])) })),
    calendarSource: cfg.calendar?.source ?? null,
  })

  const routes = {
    'GET /api/demo': async () => (DEMO ? { enabled: true, today: today() } : { status: 404, enabled: false }),
    'GET /api/today': async () => ({ today: today(), demo: !!DEMO }),
    'POST /api/today': async ({ date }) => {
      if (!DEMO) return { status: 404, problems: ['Only a demo can set the date.'] }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date ?? '')) return { status: 400, problems: ['Not a date.'] }
      demoToday = date
      dayStarted = Date.now()
      await writeFile(TODAY_FILE, JSON.stringify({ today: date }))
      await rebuild()
      await republish()
      return { today: date }
    },
    'GET /api/site': async () => ({ name: cfg.site.name }),
    'GET /api/help': helpTexts,
    'GET /api/documents': async () => year.documents(),
    // A file for a document: kept in the year's files/ folder, linked as
    // files/<name> (not documents/, which is the Documents page's folder).
    'POST /api/documents/upload': async ({ name, b64 }) => {
      const safe = String(name ?? '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '')
      if (!safe || !/\.[a-z0-9]+$/i.test(safe)) return { status: 400, problems: ['The file needs a name with an extension, like minutes.pdf.'] }
      await mkdir(join(DATA, 'files'), { recursive: true })
      await writeFile(join(DATA, 'files', safe), Buffer.from(b64, 'base64'))
      return { url: `files/${safe}`, title: name }
    },
    'GET /api/calendar': async () => year.calendar(),
    'POST /api/calendar/setup': async ({ by, keys }) => {
      const r = await year.setupYear({ by, keys, date: today(), at: stamp() })
      if (r.problems) return { status: 400, ...r }
      await rebuild()
      return r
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
      await rebuild()
      await buildPublished()
      return { reset: true }
    },
    'GET /api/types': publicTypes,
    'GET /api/events': async () => ({ events: await year.events(), banner: await year.banner(), buildError }),
    'GET /api/people': async () => people(),
    'GET /api/updates': async () => {
      const events = (await year.events()).map((e) => ({ ...e, wordingWarnings: e.edited ? wordingWarnings(e) : [] }))
      const updates = await year.updates()
      const open = updates.find((u) => u.status === 'awaiting') ?? null
      const archived = await readdir(ARCHIVE).catch(() => [])
      return { pending: pendingEvents(events), open, approvers: open ? await year.approvers(open) : null,
        history: updates.filter((u) => u.status !== 'awaiting').reverse(), events, archived,
        published: await exists(join(PUBLISHED, 'index.html')) }
    },
    'POST /api/updates/prepare': async ({ by, note }) => {
      const r = await year.prepare({ by, note, at: stamp() })
      return r.problems ? { status: 400, ...r } : r
    },
    'POST /api/updates/approve': async ({ updateId, by }) => {
      const r = await year.approve({ updateId, by, at: stamp() })
      if (r.problems) return { status: 400, ...r }
      if (r.published) {
        r.archive = await publish(r.update)
        await rebuild()
      }
      return r
    },
    'POST /api/wording': async ({ eventId, by, text }) => {
      const r = await year.editWording({ eventId, by, text, at: stamp() })
      if (r.problems) return { status: 400, ...r }
      await rebuild()
      return r
    },
    'POST /api/updates/send-back': async ({ updateId, by, comment }) => {
      const r = await year.sendBack({ updateId, by, comment, at: stamp() })
      return r.problems ? { status: 400, ...r } : r
    },
    'POST /api/check': async ({ type, answers, upload, eventId }) => {
      const { problems, warnings, banner } = eventId
        ? await year.draftCorrection(eventId, answers, withGrid(upload))
        : await year.draft(type, answers, withGrid(upload))
      return { problems, warnings, banner }
    },
    'POST /api/events': async ({ type, answers, by, upload, plan }) => {
      const r = await year.record({ type, answers, by, upload: withGrid(upload), at: stamp(), plan })
      if (r.problems) return { status: 400, problems: r.problems }
      if (upload?.uploadId) uploads.delete(upload.uploadId)
      await rebuild()
      return r
    },
    'POST /api/events/correct': async ({ eventId, answers, by, upload }) => {
      const r = await year.correct({ eventId, answers, by, upload: withGrid(upload), at: stamp() })
      if (r.problems) return { status: 400, problems: r.problems }
      if (upload?.uploadId) uploads.delete(upload.uploadId)
      await rebuild()
      return r
    },
    'POST /api/import/read': async ({ name, b64 }) => {
      const grid = await cfg.readGrid(name, Buffer.from(b64, 'base64'))
      const guess = guessMapping(grid, isAccount)
      if (!guess) return { status: 400, problems: [`No column of account numbers${cfg.ledger.example ? ` (like ${cfg.ledger.example})` : ''} was found in this file.`] }
      // A file laid out like one seen before uses the mapping chosen then.
      const remembered = (await year.profiles())[headerKey(grid, guess)]
      const mapping = remembered ? { ...guess, ...remembered } : guess
      const uploadId = `u${Date.now()}`
      uploads.set(uploadId, { name, grid })
      const width = Math.max(...grid.map((r) => r.length))
      const label = (c) => (guess.header >= 0 && String(grid[guess.header][c] ?? '').trim()) || `Column ${c + 1}`
      return { uploadId, name, mapping, remembered: !!remembered, columns: Array.from({ length: width }, (_, c) => ({ col: c, label: label(c) })),
        sample: grid.slice(0, 14).map((r) => r.map((v) => String(v ?? ''))) }
    },
    // A transcribed table: JSON in the schema (tables.js), or a sheet read by
    // gridTable. Its id and title come from the file, or are given.
    'POST /api/import/table': async ({ name, b64, id, title }) => {
      const buffer = Buffer.from(b64, 'base64')
      let table
      try {
        table = /\.json$/i.test(name)
          ? JSON.parse(buffer.toString('utf8'))
          : gridTable(await cfg.readGrid(name, buffer), {})
      } catch (e) { return { status: 400, problems: [`The file could not be read: ${e.message}`] } }
      if (table.tables) table = table.tables[0]
      const base = name.replace(/\.[a-z0-9]+$/i, '')
      table = { ...table, id: id || table.id || base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), title: title || table.title || base }
      const uploadId = `t${Date.now()}`
      uploads.set(uploadId, { name, table })
      return { uploadId, name, table: { id: table.id, title: table.title, columns: table.columns, rows: table.rows.length },
        problems: validateTable(table), findings: sumFindings(table).map((f) => f.text) }
    },
    'POST /api/import/report': async ({ uploadId, mapping, expected, date, except }) => {
      const u = uploads.get(uploadId)
      if (!u) return { status: 404, problems: ['The file is no longer loaded. Please choose it again.'] }
      return year.uploadReport(u.grid, mapping, expected, except, date || undefined)
    },
    // A banner is posted without approval: on the published site at once.
    'POST /api/banner': async ({ eventId, by }) => {
      const r = await year.postBanner(eventId, by, stamp())
      if (r.problems) return { status: 400, ...r }
      await rebuild()
      await republish()
      return r
    },
    'POST /api/banner/remove': async () => {
      await year.removeBanner()
      await rebuild()
      await republish()
      return { removed: true }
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
        return res.end(rel === 'index.html' ? text.toString('utf8').replace(/\{\{site\.name\}\}/g, cfg.site.name) : text)
      }
    }
    res.writeHead(404).end('Not found')
  }
  const json = (res, status, v) => res.writeHead(status, { 'content-type': 'application/json' }).end(JSON.stringify(v))

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost')
      const route = routes[`${req.method} ${url.pathname}`]
      if (route) {
        const result = await route(req.method === 'POST' ? await body(req) : {})
        return json(res, result.status ?? 200, result)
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

  await rebuild()
  if (!(await exists(join(PUBLISHED, 'index.html')))) await republish()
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
