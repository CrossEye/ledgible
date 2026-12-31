// The console's API as a pure handler, shared by the local Node server
// (src/node/console.js) and the hosted one (a Worker, Phase 7):
//
//   const handle = consoleApi(ctx)
//   await handle({ method, path, body, who })  ->  { status, body }
//
// `who` is the person acting, as the caller has established it: from a
// verified sign-in when hosted; locally, the name the console's own page
// sends. A request body's `by` is never read here. Every change is checked
// against the workflow by the store (or, for the few that do not reach it,
// here), and sent as one commit naming the person; a change someone else
// made meanwhile is retried from the start, twice, before giving up.
//
// ctx:
//   year      the store (console/store.js) on the year folder
//   files     that folder (node/files.js or github-files.js)
//   cfg       the instance's console configuration (node/instance.js)
//   uploads   where uploaded files wait to be saved: async get, set, delete
//   site      the site's side: rebuild() (the preview; resolves to an error
//             message or null), republish() (the published site as it
//             stands), publish(update) (after an approval; resolves to what
//             to report, such as an archive name), status() ({ published,
//             archived }), and optionally error() (the preview's build
//             error, for a host that renders it when asked rather than at
//             each rebuild)
//   help()    the help buttons' texts
//   today()   the date the console treats as today; stamp() the moment
//   snapshots true where each published update adds a dated snapshot of the
//             site (hosted, archive-on-publish); the local console keeps
//             its own frozen copies instead

import { guessMapping } from '../import.js'
import { gridTable, sumFindings, validateTable } from '../tables.js'
import { may } from '../workflow.js'
import { accountTest } from '../year.js'
import { headerKey, pendingEvents, wordingWarnings } from './store.js'

const fromBase64 = (b64) => (globalThis.Buffer
  ? globalThis.Buffer.from(b64, 'base64')
  : Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)))
const text = (bytes) => new TextDecoder().decode(bytes)

const ACTIONS = ['record', 'prepare', 'wording', 'banner', 'correct']

const nextDay = (iso) => {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

export const consoleApi = ({ year, files, cfg, uploads, site, help, today, stamp, snapshots = false, id = () => Date.now().toString(36) }) => {
  const isAccount = accountTest(cfg.ledger)
  let buildError = null
  const rebuild = async () => { buildError = await site.rebuild() }

  const allowed = (who, action) => {
    const r = may(cfg.workflow, cfg.people, who, action, today())
    return r.ok ? null : { status: 403, problems: [r.reason ?? `${who} may not do that.`] }
  }

  // Event types without their functions, for the form; the stage
  // question's options are the year's stages.
  const publicTypes = async () => {
    const y = await year.readYear()
    const stages = y.stages.filter((s) => !s.history).map((s) => [s.id, s.label])
    return Object.fromEntries(Object.entries(cfg.types).map(([tid, t]) => [tid, { label: t.label, kind: t.kind, upload: t.upload ?? false, noBanner: !!t.noBanner,
      // With no versions yet, there is nothing to tie a document to.
      questions: t.questions.filter((q) => q.kind !== 'stage' || stages.length).map((q) => (q.kind === 'stage' ? { ...q, kind: 'choice', options: stages } : q)) }]))
  }

  // What each person may do today.
  const people = () => ({
    people: cfg.people.people.map((p) => ({ name: p.name, title: p.title,
      may: Object.fromEntries(ACTIONS.map((a) => [a, may(cfg.workflow, cfg.people, p.name, a, today()).ok])) })),
    calendarSource: cfg.calendar?.source ?? null,
  })

  const withGrid = async (upload) => {
    if (!upload?.uploadId) return null
    const u = await uploads.get(upload.uploadId)
    if (!u) return null
    // A table's id and title as the person gave them in the form.
    return u.table ? { ...upload, table: { ...u.table, ...(upload.id ? { id: upload.id } : {}), ...(upload.title ? { title: upload.title } : {}) } } : { ...upload, ...u }
  }

  // Reads. Nothing here changes the year.
  const reads = {
    'GET /api/today': async () => ({ today: today(), demo: false }),
    'GET /api/site': async () => ({ name: cfg.site.name }),
    'GET /api/me': async ({ who }) => ({ name: who ?? null }),
    'GET /api/help': () => help(),
    'GET /api/documents': async () => year.documents(),
    'GET /api/calendar': async () => year.calendar(),
    'GET /api/types': publicTypes,
    'GET /api/events': async () => ({ events: await year.events(), banner: await year.banner(), buildError: site.error ? await site.error() : buildError }),
    'GET /api/people': async () => people(),
    // The last build of the published site, where the host can tell (the
    // hosted console asks GitHub Actions): { status, conclusion, url, at }.
    'GET /api/publishing': async () => ({ run: site.publishing ? await site.publishing() : null }),
    'GET /api/updates': async () => {
      const events = (await year.events()).map((e) => ({ ...e, wordingWarnings: e.edited ? wordingWarnings(e) : [] }))
      const updates = await year.updates()
      const open = updates.find((u) => u.status === 'awaiting') ?? null
      const { published, archived } = await site.status()
      return { pending: pendingEvents(events), open, approvers: open ? await year.approvers(open) : null,
        history: updates.filter((u) => u.status !== 'awaiting').reverse(), events, archived, published }
    },
    // Checks of a draft and of uploaded files: they change nothing in the
    // year, but are for people who may record.
    'POST /api/check': async ({ body: { type, answers, upload, eventId } }) => {
      const { problems, warnings, banner } = eventId
        ? await year.draftCorrection(eventId, answers, await withGrid(upload))
        : await year.draft(type, answers, await withGrid(upload))
      return { problems, warnings, banner }
    },
    'POST /api/import/read': async ({ who, body: { name, b64 } }) => {
      const denied = allowed(who, 'record')
      if (denied) return denied
      const grid = await cfg.readGrid(name, fromBase64(b64))
      const guess = guessMapping(grid, isAccount)
      if (!guess) return { status: 400, problems: [`No column of account numbers${cfg.ledger.example ? ` (like ${cfg.ledger.example})` : ''} was found in this file.`] }
      // A file laid out like one seen before uses the mapping chosen then.
      const remembered = (await year.profiles())[headerKey(grid, guess)]
      const mapping = remembered ? { ...guess, ...remembered } : guess
      const uploadId = `u${id()}`
      await uploads.set(uploadId, { name, grid })
      const width = Math.max(...grid.map((r) => r.length))
      const label = (c) => (guess.header >= 0 && String(grid[guess.header][c] ?? '').trim()) || `Column ${c + 1}`
      return { uploadId, name, mapping, remembered: !!remembered, columns: Array.from({ length: width }, (_, c) => ({ col: c, label: label(c) })),
        sample: grid.slice(0, 14).map((r) => r.map((v) => String(v ?? ''))) }
    },
    // A transcribed table: JSON in the schema (tables.js), or a sheet read by
    // gridTable. Its id and title come from the file, or are given.
    'POST /api/import/table': async ({ who, body: { name, b64, id: tid, title } }) => {
      const denied = allowed(who, 'record')
      if (denied) return denied
      const bytes = fromBase64(b64)
      let table
      try {
        table = /\.json$/i.test(name)
          ? JSON.parse(text(bytes))
          : gridTable(await cfg.readGrid(name, bytes), {})
      } catch (e) { return { status: 400, problems: [`The file could not be read: ${e.message}`] } }
      if (table.tables) table = table.tables[0]
      const base = name.replace(/\.[a-z0-9]+$/i, '')
      table = { ...table, id: tid || table.id || base.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, ''), title: title || table.title || base }
      const uploadId = `t${id()}`
      await uploads.set(uploadId, { name, table })
      return { uploadId, name, table: { id: table.id, title: table.title, columns: table.columns, rows: table.rows.length },
        problems: validateTable(table), findings: sumFindings(table).map((f) => f.text) }
    },
    'POST /api/import/report': async ({ body: { uploadId, mapping, expected, date, except } }) => {
      const u = await uploads.get(uploadId)
      if (!u) return { status: 404, problems: ['The file is no longer loaded. Please choose it again.'] }
      return year.uploadReport(u.grid, mapping, expected, except, date || undefined)
    },
  }

  // Changes. Each runs the store's operation and says what to commit and
  // what the site needs after: 'rebuild' (the preview), 'republish' (the
  // published site too) or 'publish' (an approved update).
  const changes = {
    // A file for a document: kept in the year's files/ folder, linked as
    // files/<name> (not documents/, which is the Documents page's folder).
    'POST /api/documents/upload': async ({ who, body: { name, b64 } }) => {
      const denied = allowed(who, 'record')
      if (denied) return { result: denied }
      const safe = String(name ?? '').replace(/[^\w.-]+/g, '-').replace(/^-+|-+$/g, '')
      if (!safe || !/\.[a-z0-9]+$/i.test(safe)) return { result: { status: 400, problems: ['The file needs a name with an extension, like minutes.pdf.'] } }
      await files.write(`files/${safe}`, fromBase64(b64))
      return { result: { url: `files/${safe}`, title: name }, commit: `Add the file ${safe}` }
    },
    'POST /api/calendar/setup': async ({ who, body: { keys } }) => ({
      result: await year.setupYear({ by: who, keys, date: today(), at: stamp() }), commit: 'Set up the year', after: 'rebuild',
    }),
    'POST /api/updates/prepare': async ({ who, body: { note } }) => {
      const r = await year.prepare({ by: who, note, at: stamp() })
      return { result: r, commit: 'Prepare an update', for: r.update?.preparedFor }
    },
    'POST /api/updates/approve': async ({ who, body: { updateId } }) => {
      const r = await year.approve({ updateId, by: who, at: stamp() })
      // The snapshot, in the same commit: the site the next morning, which
      // is the site as this update leaves it.
      if (r.published && snapshots) {
        const steps = (await year.events()).filter((e) => r.update.events.includes(e.id))
        await year.addSnapshot({
          at: nextDay(today()),
          title: [...new Set(steps.map((e) => cfg.types[e.type]?.label ?? e.type))].join('; '),
          text: steps.map((e) => e.timeline?.text).filter(Boolean).join(' ') || r.update.note || '',
        })
      }
      return r.published
        ? { result: r, commit: 'Approve and publish an update', publishes: true, after: 'publish' }
        : { result: r, commit: 'Approve an update' }
    },
    'POST /api/updates/send-back': async ({ who, body: { updateId, comment } }) => ({
      result: await year.sendBack({ updateId, by: who, comment, at: stamp() }), commit: 'Send an update back',
    }),
    'POST /api/wording': async ({ who, body: { eventId, text: t } }) => ({
      result: await year.editWording({ eventId, by: who, text: t, at: stamp() }), commit: 'Edit the wording of a step', after: 'rebuild',
    }),
    'POST /api/events': async ({ who, body: { type, answers, upload, plan } }) => {
      const r = await year.record({ type, answers, by: who, upload: await withGrid(upload), at: stamp(), plan })
      return { result: r.problems ? { problems: r.problems } : r, commit: `Record a step: ${cfg.types[type]?.label ?? type}`, for: r.event?.for, after: 'rebuild', upload: upload?.uploadId }
    },
    'POST /api/events/correct': async ({ who, body: { eventId, answers, upload } }) => {
      const r = await year.correct({ eventId, answers, by: who, upload: await withGrid(upload), at: stamp() })
      return { result: r.problems ? { problems: r.problems } : r, commit: 'Correct a step', after: 'rebuild', upload: upload?.uploadId }
    },
    // A banner is posted without approval: on the published site at once.
    'POST /api/banner': async ({ who, body: { eventId } }) => ({
      result: await year.postBanner(eventId, who, stamp()), commit: 'Post a banner', publishes: true, after: 'republish',
    }),
    'POST /api/banner/remove': async ({ who }) => {
      const denied = allowed(who, 'banner')
      if (denied) return { result: denied }
      await year.removeBanner()
      return { result: { removed: true }, commit: 'Remove the banner', publishes: true, after: 'republish' }
    },
  }

  const change = async (route, req) => {
    for (let tries = 0; ; tries++) {
      files.discard()
      const c = await route(req)
      const r = c.result
      if (r.problems) { files.discard(); return { status: r.status ?? 400, body: { ...r, status: undefined } } }
      try {
        if (c.commit) r.commit = await files.commit({ message: c.commit, by: req.who, for: c.for, skipCi: !c.publishes })
      } catch (e) {
        if (e.code === 'conflict' && tries < 2) continue
        throw e
      }
      if (c.upload) await uploads.delete(c.upload)
      if (c.after === 'publish') r.archive = await site.publish(r.update)
      if (c.after === 'publish' || c.after === 'rebuild' || c.after === 'republish') await rebuild()
      if (c.after === 'republish') await site.republish()
      return { status: 200, body: r }
    }
  }

  const handle = async ({ method, path, body = {}, who = null }) => {
    const key = `${method} ${path}`
    try {
      if (reads[key]) {
        // Read from the year as it now stands.
        files.discard()
        if (method === 'POST' && !who) return { status: 401, body: { problems: ['Please sign in.'] } }
        const r = await reads[key]({ who, body })
        if (Array.isArray(r) || r?.status === undefined) return { status: 200, body: r }
        const { status, ...rest } = r
        return { status, body: rest }
      }
      if (changes[key]) {
        if (!who) return { status: 401, body: { problems: ['Please sign in.'] } }
        return await change(changes[key], { who, body })
      }
      return null
    } catch (e) {
      files.discard()
      return e.code === 'conflict'
        ? { status: 409, body: { problems: [e.message] } }
        : { status: 500, body: { problems: [String(e.message ?? e)] } }
    }
  }

  handle.rebuild = rebuild
  return handle
}

// Where uploads wait in one process (the local console).
export const memoryUploads = () => {
  const m = new Map()
  return { get: async (k) => m.get(k) ?? null, set: async (k, v) => { m.set(k, v) }, delete: async (k) => { m.delete(k) }, clear: () => m.clear() }
}
