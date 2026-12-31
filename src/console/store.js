// The console's operations on a year folder, shared by the web console, the
// replay and the demo runner: check an event, record it, correct it, post a
// banner, prepare an update, approve it or send it back.
//
// A year folder holds year.json, the version files (versions/*.csv),
// events.json (everything recorded), updates.json, banner.json and
// import-profile.json. Recording an event updates the year: a version
// becomes a stage, an amount becomes a total-only step.
//
// Every write waits for approval: an event stays "recorded" until an update
// holding it is approved, and the public build (publishedOnly) leaves out
// what only unapproved events made. A version or amount saved while a
// published step holds its id waits under `<id>@<event id>` (see settle).
//
// store(files, instance):
//   files      the year folder (node/files.js: read, write, remove, list)
//   instance   { types, calendar, workflow, people, ledger, readGrid }:
//              the event types (events.js), the calendar config, the
//              workflow and people configs, the ledger ({ account }), and a
//              function reading a spreadsheet into a grid

import { planStatus, planYear } from '../calendar.js'
import { linkList, relevant, validate } from '../events.js'
import { report } from '../import.js'
import { sumFindings, validateTable } from '../tables.js'
import { amountsAt } from '../components.js'
import { approvalBlock, approversFor, describe, evaluate, may, ruleFor } from '../workflow.js'
import { accountTest, assemble, baseId, parseCsv, settle, total, WAITING } from '../year.js'

// Numbers and amounts in edited wording that appear neither in the generated
// wording nor in the recorded answers ("$4,565,461", "6 to 1", "2025").
const numbersIn = (s) => (String(s).match(/\d[\d,]*(?:\.\d+)?/g) ?? []).map((n) => n.replace(/,/g, '').replace(/\.0+$/, ''))
export const unknownNumbers = (edited, original, answers = {}) => {
  const known = new Set([...numbersIn(original), ...Object.values(answers).flatMap((v) => (typeof v === 'string' || typeof v === 'number' ? numbersIn(v) : []))])
  // Dates are known in their parts (2025-05-27 gives 2025, 05, 5, 27).
  for (const v of Object.values(answers)) {
    if (typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v)) v.split('-').forEach((p) => { known.add(p); known.add(String(Number(p))) })
  }
  // Year labels ("2024–25") are names, not figures; the rest are reported
  // as written ("$4,565,416").
  const text = String(edited).replace(/\b\d{4}[–-]\d{2}\b/g, ' ')
  const tokens = text.match(/\$?\d+(?:,\d{3})*(?:\.\d+)?%?/g) ?? []
  return [...new Set(tokens.filter((t) => !known.has(numbersIn(t)[0])))]
}

// Edited wording that mentions figures nobody recorded.
export const wordingWarnings = (e) => {
  const extra = unknownNumbers(e.timeline.text, e.edited?.original ?? '', e.answers)
  return extra.length ? [`The wording mentions ${extra.join(', ')}, which ${extra.length === 1 ? 'is' : 'are'} not in the recorded answers. Please check.`] : []
}

// Events recorded but in no open or published update.
export const pendingEvents = (events) => events.filter((e) => e.status === 'recorded' && !e.update)

export const headerKey = (grid, m) => (m && m.header >= 0 ? grid[m.header].map((v) => String(v ?? '').trim()).join('|') : '')

const dayOf = (at) => (at ?? new Date().toISOString()).slice(0, 10)

export const store = (files, instance) => {
  const { types, workflow, people, ledger = {} } = instance
  const isAccount = accountTest(ledger)
  const totalRow = ledger.totalRow ? new RegExp(ledger.totalRow, 'i') : undefined
  const typeOf = (kind) => Object.values(types).find((t) => t.kind === kind)

  const readJson = async (p, fallback) => { const b = await files.read(p); return b ? JSON.parse(b.toString('utf8')) : fallback }
  const writeJson = (p, v) => files.write(p, `${JSON.stringify(v, null, 2)}\n`)
  const yearConfig = () => readJson('year.json')
  const events = () => readJson('events.json', [])
  const updates = () => readJson('updates.json', [])
  // The year with its figures read in (as data/year.js assembles it).
  const readYear = async () => {
    const config = await yearConfig()
    const rows = {}
    for (const n of new Set(config.stages.map((s) => s.file).filter(Boolean))) rows[n] = parseCsv((await files.read(n)).toString('utf8'))
    return { ...assemble(config, rows, ledger), events: await events() }
  }
  const allowed = async (action, by, at) => may(workflow, people, by, action, dayOf(at))

  // This year's versions and total-only steps, in date order, as the draft
  // has them (waiting ones in place of the ones they supersede).
  // except: the version and step ids of a step being corrected.
  const steps = async (exceptIds = []) => {
    const except = exceptIds.map(baseId)
    const y = settle(await readYear())
    const fulls = y.stages.filter((s) => !s.history && !except.includes(s.id)).sort((a, b) => a.date.localeCompare(b.date))
    const all = [...fulls, ...(y.summarySteps ?? []).filter((s) => !except.includes(s.id))].sort((a, b) => a.date.localeCompare(b.date))
    return { y, fulls, all }
  }

  // The checked report for an uploaded grid, compared with the newest version.
  const uploadReport = async (grid, mapping, expected, except, date) => {
    const { y, fulls } = await steps(except)
    const previous = (date ? fulls.filter((s) => s.date <= date) : fulls).at(-1) ?? null
    const r = report(grid, mapping, previous?.amounts ?? {}, expected ? Math.round(Number(expected) * 100) : null, isAccount, totalRow)
    const desc = Object.fromEntries(r.rows.map((x) => [x.account, x.description]))
    return { ...r, hasPrevious: !!previous, previousLabel: previous?.label ?? null,
      changed: r.changed.map((c) => ({ ...c, description: desc[c.account] || y.descriptions[c.account] || '' })) }
  }

  // What the type checks need: the latest total, the latest amount set, and
  // (for uploads) the file's report.
  const context = async (t, answers, upload, except) => {
    // The steps up to this one's date (a correction may be of an early step).
    const { all: every } = await steps(except)
    const all = answers.date ? every.filter((s) => s.date <= answers.date) : every
    const last = all.at(-1)
    const lastAmount = [...all].reverse().find((s) => s.setBy && s.total != null)
    const parts = last && instance.components ? amountsAt(all, instance.components, last, ledger.id) : {}
    const ctx = {
      previousAmount: last ? Math.round((last.amounts ? total(last.amounts) : last.total ?? total(last.components ?? {})) / 100) : null,
      previousParts: Object.fromEntries(Object.entries(parts).map(([k, v]) => [k, Math.round(v / 100)])),
      amount: lastAmount ? Math.round(lastAmount.total / 100) : null,
    }
    if (t?.upload === 'table' && upload?.table) {
      ctx.table = { table: upload.table, problems: validateTable(upload.table), findings: sumFindings(upload.table) }
    } else if (t?.upload && upload?.grid) {
      ctx.report = await uploadReport(upload.grid, upload.mapping, answers.expected, except, answers.date)
      ctx.hasPrevious = ctx.report.hasPrevious
    }
    return ctx
  }

  // Problems block saving; warnings are shown and must be read, not fixed.
  const draft = async (type, answers, upload, except) => {
    const t = types[type]
    if (!t) return { problems: [`Unknown event type: ${type}`], warnings: [] }
    const ctx = await context(t, answers, upload, except)
    const problems = validate(t, answers, ctx)
    if (problems.length) return { problems, warnings: [], ctx }
    const warnings = t.warn?.(answers, ctx) ?? []
    return { problems, warnings, ctx, banner: t.banner(answers, ctx), timeline: t.timeline(answers, ctx) }
  }

  // The id a new version or amount is saved under: its own, or, when another
  // step already holds that, a waiting id until approval (see settle).
  const saveId = (taken, id, eventId) => (taken.some((s) => s.id === id) ? `${id}${WAITING}${eventId}` : id)

  const saveVersion = async (t, answers, upload, eventId) => {
    const r = report(upload.grid, upload.mapping, {}, null, isAccount, totalRow)
    const { date, kind } = answers
    const y = await yearConfig()
    const st = t.stage(answers)
    const id = saveId(y.stages, st.id, eventId)
    // A waiting version gets its own file, so the published one is untouched.
    const file = `versions/${date}-${kind}${id.includes(WAITING) ? `-${eventId}` : ''}.csv`
    const q = (s) => (/[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
    const lines = r.rows.map((x) => `${x.account},${q(x.description)},${(x.cents / 100).toFixed(2)}`)
    await files.write(file, ['account,description,amount', ...lines, ''].join('\n'))
    const { id: _, ...named } = st
    y.stages = [...y.stages.filter((s) => s.id !== id), { id, date, ...named, file, column: 'amount' }]
    await writeJson('year.json', y)
    if (upload.mapping.header !== undefined) {
      const profiles = await readJson('import-profile.json', {})
      profiles[headerKey(upload.grid, upload.mapping)] = { account: upload.mapping.account, description: upload.mapping.description, amount: upload.mapping.amount }
      await writeJson('import-profile.json', profiles)
    }
    return { file, stage: id, total: r.total }
  }

  // An amount is a total-only step of the year.
  const saveAmount = async (t, answers, eventId) => {
    const y = await yearConfig()
    const st = t.step(answers)
    const id = saveId(y.summarySteps ?? [], st.id, eventId)
    const figures = st.components ? { components: st.components } : { total: Math.round(Number(answers.amount) * 100), ...(st.component ? { component: st.component } : {}) }
    const step = { id, date: answers.date, short: st.short, label: st.label, ...figures, setBy: t.id, event: eventId }
    y.summarySteps = [...(y.summarySteps ?? []).filter((s) => s.id !== id), step]
    await writeJson('year.json', y)
    return id
  }

  const clean = (type, raw) => ({ ...relevant(types[type], raw), documents: linkList(raw.documents).map((x) => ({ title: x.title.trim(), url: x.url.trim() })) })
  const drafted = (type, answers, d) => ({ banner: d.banner, timeline: d.timeline, ...(types[type].listing ? { listing: types[type].listing(answers) } : {}), warnings: d.warnings })

  // A version or amount leaves the year when its step is corrected (the
  // corrected one is saved in its place).
  const dropSaved = async (e) => {
    const y = await yearConfig()
    y.stages = y.stages.filter((s) => s.id !== e.version?.stage)
    y.summarySteps = (y.summarySteps ?? []).filter((s) => s.id !== e.step)
    await writeJson('year.json', y)
  }

  // A table is kept with its event until approved (year.js withUploads).
  const saveTable = async (answers, upload, eventId) => {
    const doc = linkList(answers.documents)[0]
    const table = { ...upload.table, date: answers.date, ...(doc && !upload.table.source ? { source: { doc: doc.title, url: doc.url } } : {}) }
    const u = await readJson('tables-uploaded.json', { uploads: [] })
    u.uploads = [...u.uploads.filter((x) => x.event !== eventId), { set: answers.set, table, event: eventId }]
    await writeJson('tables-uploaded.json', u)
    return { set: answers.set, id: table.id }
  }

  const savedIds = (e) => [e?.version?.stage, e?.step].filter(Boolean)
  const saveFigures = async (t, answers, upload, eventId) => ({
    ...(t.upload === 'table' ? { table: await saveTable(answers, upload, eventId) } : {}),
    ...(t.upload && t.upload !== 'table' ? { version: await saveVersion(t, answers, upload, eventId) } : {}),
    ...(t.kind === 'amount' || t.kind === 'amounts' ? { step: await saveAmount(t, answers, eventId) } : {}),
  })

  // plan: the key of the year-calendar item an announcement is about.
  const record = async ({ type, answers: raw, by, upload, at, replaces, plan }) => {
    const ok = await allowed('record', by, at)
    if (!ok.ok) return { problems: [`${by || 'Someone not on the list'} may not record events.`] }
    if (!types[type]) return { problems: [`Unknown event type: ${type}`] }
    const answers = clean(type, raw)
    const old = replaces ? (await events()).find((x) => x.id === replaces) : null
    const d = await draft(type, answers, upload, savedIds(old))
    if (d.problems.length) return { problems: d.problems }
    const all = await events()
    const event = { id: `${answers.date}-${type}-${all.length + 1}`, type, answers, by, ...(ok.for ? { for: ok.for } : {}), recordedAt: at ?? new Date().toISOString(),
      ...drafted(type, answers, d), status: 'recorded', ...(replaces ? { replaces } : {}), ...(plan ? { plan } : {}) }
    Object.assign(event, await saveFigures(types[type], answers, upload, event.id))
    await writeJson('events.json', [...all, event])
    return { event }
  }

  // A saved version's own figures, as an upload: correcting other answers
  // (documents, the explanation) does not need the spreadsheet again.
  const savedUpload = async (e) => {
    if (e.table) return { table: (await readJson('tables-uploaded.json', { uploads: [] })).uploads.find((u) => u.event === e.id)?.table ?? null }
    if (!e.version?.file) return null
    const grid = await instance.readGrid(e.version.file, await files.read(e.version.file))
    return { grid, mapping: { header: 0, account: 0, description: 1, amount: 2 } }
  }

  // The checks a correction would get, for the form as it is filled in.
  const draftCorrection = async (eventId, raw, upload) => {
    const e = (await events()).find((x) => x.id === eventId)
    if (!e) return { problems: ['No such step.'], warnings: [] }
    return draft(e.type, clean(e.type, raw), upload ?? await savedUpload(e), savedIds(e))
  }

  // Correct a step's answers. Before it is sent for approval, the step is
  // changed in place (the earlier answers are kept with it). Once it is
  // published, the correction is a new step that replaces it on the site
  // when approved. A step waiting for approval must be sent back first.
  const correct = async ({ eventId, answers: raw, by, upload: given, at }) => {
    if (!(await allowed('correct', by, at)).ok) return { problems: [`${by || 'Someone not on the list'} may not correct steps.`] }
    const all = await events()
    const e = all.find((x) => x.id === eventId)
    if (!e) return { problems: ['No such step.'] }
    if (all.some((x) => x.replaces === e.id)) return { problems: ['This step has already been corrected. Correct the newer step instead.'] }
    if (e.update && e.status !== 'published') return { problems: ['This step has been sent for approval. Ask the approver to send it back to correct it.'] }
    const upload = given ?? await savedUpload(e)
    if (e.status === 'published') return record({ type: e.type, answers: raw, by, upload, at, replaces: e.id })
    const answers = clean(e.type, raw)
    const d = await draft(e.type, answers, upload, savedIds(e))
    if (d.problems.length) return { problems: d.problems }
    await dropSaved(e)
    const { edited: _, ...rest } = e
    const event = { ...rest, answers, ...drafted(e.type, answers, d),
      corrections: [...(e.corrections ?? []), { by, at: at ?? new Date().toISOString(), before: e.answers }] }
    Object.assign(event, await saveFigures(types[e.type], answers, upload, e.id))
    await writeJson('events.json', all.map((x) => (x.id === e.id ? event : x)))
    return { event, corrected: true }
  }

  // ---------- the year's calendar ----------

  const calendar = async () => {
    if (!instance.calendar) return []
    const y = await yearConfig()
    const ann = typeOf('announcement')
    return planStatus(planYear(instance.calendar, y.year), await events())
      .map((it) => ({ ...it, preview: it.announce && ann ? ann.listing(it.announce) : null }))
  }

  // Set up the year: draft an announcement for each chosen calendar item, as
  // of `date` (the date they are announced). They go into the next update.
  const setupYear = async ({ by, keys, date, at }) => {
    const ann = typeOf('announcement')
    const items = (await calendar()).filter((it) => keys.includes(it.key) && it.announce)
    if (!ann || !items.length) return { problems: ['Choose at least one item.'] }
    const made = []
    for (const it of items) {
      const r = await record({ type: ann.id, answers: { date, ...it.announce }, by, at, plan: it.key })
      if (r.problems) return { problems: [`${it.label}: ${r.problems.join(' ')}`] }
      made.push(r.event)
    }
    return { events: made }
  }

  // ---------- banners ----------

  const postBanner = async (eventId, by, at) => {
    if (by && !(await allowed('banner', by, at)).ok) return { problems: [`${by} may not post banners.`] }
    const event = (await events()).find((e) => e.id === eventId)
    if (!event) return { problems: ['No such event'] }
    if (!event.banner) return { problems: ['This kind of step has no banner.'] }
    await writeJson('banner.json', { date: event.answers.date, text: event.banner, eventId, by, postedAt: at ?? new Date().toISOString() })
    return { posted: true }
  }

  const removeBanner = () => files.write('banner.json', 'null\n')

  // ---------- updates and approval ----------

  const open = async () => (await updates()).find((u) => u.status === 'awaiting') ?? null

  // The rule an update needs: the default, and any for the types it holds.
  const ruleOf = async (update) => {
    const all = await events()
    return ruleFor(workflow, update.events.map((id) => all.find((e) => e.id === id)?.type).filter(Boolean))
  }

  // Bundle every pending event into an update awaiting approval.
  const prepare = async ({ by, note = '', at }) => {
    const ok = await allowed('prepare', by, at)
    if (!ok.ok) return { problems: [`${by || 'This person'} may not prepare updates.`] }
    if (await open()) return { problems: ['An update is already waiting for approval.'] }
    const all = await events()
    const pending = pendingEvents(all)
    if (!pending.length) return { problems: ['There is nothing new to publish.'] }
    const list = await updates()
    const update = { id: `u${list.length + 1}`, events: pending.map((e) => e.id), preparedBy: by, ...(ok.for ? { preparedFor: ok.for } : {}),
      preparedAt: at ?? new Date().toISOString(), note: note.trim(), status: 'awaiting' }
    const ids = new Set(update.events)
    await writeJson('events.json', all.map((e) => (ids.has(e.id) ? { ...e, update: update.id } : e)))
    await writeJson('updates.json', [...list, update])
    return { update }
  }

  const decide = async (updateId, by, at, change) => {
    const list = await updates()
    const update = list.find((u) => u.id === updateId)
    if (!update) return { problems: ['No such update.'] }
    const rule = await ruleOf(update)
    const block = approvalBlock(people, by, update, rule, dayOf(at))
    if (block) return { problems: [block] }
    return change(list, update, rule)
  }

  // Who could approve the open update now, and the rule in plain words.
  const approvers = async (update) => {
    const rule = await ruleOf(update)
    return { rule: describe(workflow, rule), people: approversFor(people, update, rule, dayOf()) }
  }

  // Publish: the update's events become published, and a banner posted
  // before the update was prepared is replaced by it.
  const publish = async (list, update, done) => {
    const ids = new Set(update.events)
    const all = await events()
    // A published correction takes the place of the step it corrects: that
    // step's version or amount leaves the year unless the correction reuses it.
    for (const e of all.filter((x) => ids.has(x.id) && x.replaces)) {
      const old = all.find((x) => x.id === e.replaces)
      if (old) await dropSaved({ version: old.version?.stage !== e.version?.stage ? old.version : null, step: old.step !== e.step ? old.step : null })
    }
    // The update's waiting versions and amounts take their own ids now, in
    // place of the ones they supersede.
    const mine = new Set(all.filter((e) => ids.has(e.id)).flatMap((e) => [e.version?.stage, e.step]).filter(Boolean))
    const y = await yearConfig()
    const { stages, summarySteps, events: settled } = settle({ ...y, events: all }, (id) => mine.has(id))
    await writeJson('year.json', { ...y, stages, ...(summarySteps ? { summarySteps } : {}) })
    await writeJson('events.json', settled.map((e) => (ids.has(e.id) ? { ...e, status: 'published' } : e)))
    await writeJson('updates.json', list.map((u) => (u.id === update.id ? done : u)))
    const banner = await readJson('banner.json', null)
    if (banner && (ids.has(banner.eventId) || banner.postedAt <= update.preparedAt)) await removeBanner()
  }

  // Approve: the approval is kept; when the rule is met, the update is
  // published. Returns { update, published }.
  const approve = ({ updateId, by, at }) => decide(updateId, by, at, async (list, update, rule) => {
    const when = at ?? new Date().toISOString()
    const approvals = [...(update.approvals ?? []), { by, at: when }]
    const e = evaluate(rule, approvals, people, dayOf(at))
    if (!e.met) {
      const waiting = { ...update, approvals }
      await writeJson('updates.json', list.map((u) => (u.id === update.id ? waiting : u)))
      return { update: waiting, published: false }
    }
    const done = { ...update, approvals, status: 'published', approvedBy: by, approvedAt: when, emergency: e.flags.includes('emergency'),
      ...(e.flags.length ? { flags: e.flags } : {}), rule: describe(workflow, rule) }
    await publish(list, update, done)
    return { update: done, published: true }
  })

  // Edit a step's wording on the site while it is in the draft (not sent for
  // approval, not published). text null restores the generated wording.
  const editWording = async ({ eventId, by, text, at }) => {
    if (!(await allowed('wording', by, at)).ok) return { problems: [`${by || 'This person'} may not edit wording.`] }
    const all = await events()
    const e = all.find((x) => x.id === eventId)
    if (!e) return { problems: ['No such step.'] }
    if (e.status === 'published') return { problems: ['This step is already published.'] }
    if (e.update) return { problems: ['This step has been sent for approval. Ask the approver to send it back to change it.'] }
    const original = e.edited?.original ?? e.timeline.text
    let changed
    if (text === null || text.trim() === original) {
      const { edited: _, ...rest } = e
      changed = { ...rest, timeline: { ...e.timeline, text: original } }
    } else {
      if (!text.trim()) return { problems: ['The wording cannot be empty.'] }
      changed = { ...e, timeline: { ...e.timeline, text: text.trim() }, edited: { by, at: at ?? new Date().toISOString(), original } }
    }
    await writeJson('events.json', all.map((x) => (x.id === eventId ? changed : x)))
    return { event: changed, warnings: changed.edited ? wordingWarnings(changed) : [] }
  }

  // Send back with a comment: the events return to the draft.
  const sendBack = ({ updateId, by, comment = '', at }) => decide(updateId, by, at, async (list, update) => {
    if (!comment.trim()) return { problems: ['Please say what needs to change.'] }
    const returned = { ...update, status: 'returned', returnedBy: by, returnedAt: at ?? new Date().toISOString(), comment: comment.trim() }
    const ids = new Set(update.events)
    await writeJson('events.json', (await events()).map((e) => {
      if (!ids.has(e.id)) return e
      const { update: _, ...rest } = e
      return rest
    }))
    await writeJson('updates.json', list.map((u) => (u.id === update.id ? returned : u)))
    return { update: returned }
  })

  // A dated snapshot of the published site: the site on the morning of
  // `at` (one a morning; a later one that morning replaces it).
  const addSnapshot = async ({ at, title, text }) => {
    const y = await yearConfig()
    y.snapshots = [...(y.snapshots ?? []).filter((s) => s.at !== at), { at, title, text }]
    await writeJson('year.json', y)
  }

  return {
    draft, draftCorrection, record, correct, calendar, setupYear, postBanner, removeBanner, uploadReport, prepare, approve, sendBack, updates, editWording, approvers, addSnapshot,
    events, readYear,
    people: () => people,
    // Every document cited so far (the year's sources and steps), once each.
    documents: async () => {
      const y = await yearConfig()
      const all = [...Object.values(y.sources ?? {}), ...(await events()).flatMap((e) => e.answers.documents ?? [])]
      const seen = new Set()
      return all.filter((d) => d.url && !seen.has(d.url) && seen.add(d.url)).map(({ title, url }) => ({ title, url }))
    },
    banner: () => readJson('banner.json', null),
    profiles: () => readJson('import-profile.json', {}),
  }
}
