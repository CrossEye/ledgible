// The console demo: a script of a budget year (demo/<year>.json), the
// spreadsheets it needs, a runner that plays it through the console's store
// (so a test proves every step works as the page says), and the demo page.
//
//   node tools/demo.mjs <instance> page [demo/2025-26.json]
//        writes <instance>/console/demo.html
//   node tools/demo.mjs <instance> run [demo/2025-26.json] [--out dir]
//        plays it into <instance>/work/demo/<year>
//
// The script's paths (start, files' csv) are relative to the instance.
//
// Script: { year, title, start, intro, files, scenes: [{ date, title,
// staged?, actions }] }. An action is one of:
//   { do: 'reset' }                     start from the empty year
//   { do: 'record', who, type, answers, key?, file?, column?, first?, warns?, banner? }
//       first: { answers, says }: try these answers first; the console must refuse
//       warns: the warning the console must show when it is saved
//   { do: 'correct', who, ref, answers, published? }
//   { do: 'prepare', who, note? }  { do: 'approve', who }  { do: 'sendBack', who, comment }
//   { do: 'look', where: 'preview' | 'site', text }
// Any action may carry note (shown on the page) and staged (marked "demo only").

import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import ExcelJS from 'exceljs'
import { planYear } from '../src/calendar.js'
import { applies } from '../src/events.js'
import { guessMapping } from '../src/import.js'
import { evaluate, ruleFor } from '../src/workflow.js'
import { accountTest, parseCsv } from '../src/year.js'
import { consoleConfig, openYear } from '../src/node/instance.js'
import { readGrid } from '../src/node/read-grid.js'
import { isMain } from '../src/node/main.js'

export const readScript = async (path) => JSON.parse(await readFile(path, 'utf8'))

// The instance's console configuration, set by runDemo and page.
let cfg = null
let TYPES = {}
const use = async (instance) => {
  cfg = await consoleConfig(instance)
  TYPES = cfg.types
  return cfg
}
const isAnnouncement = (type) => TYPES[type]?.kind === 'announcement'

// The spreadsheets, in the layout a budget system exports: title lines, a
// heading row, one row per account, and a final total.
export const makeFiles = async (instance, script) => {
  const out = {}
  for (const [key, f] of Object.entries(script.files)) {
    const rows = parseCsv(await readFile(join(instance, f.csv), 'utf8'))
    const wb = new ExcelJS.Workbook()
    const ws = wb.addWorksheet('Budget')
    for (const t of f.title) ws.addRow([t])
    ws.addRow([])
    ws.addRow(['Account Number', 'Account Description', ...f.columns.map(([, label]) => label)])
    for (const r of rows) ws.addRow([r.account, r.description, ...f.columns.map(([col]) => Number(r[col]))])
    const sum = (col) => Math.round(rows.reduce((s, r) => s + Math.round(Number(r[col]) * 100), 0)) / 100
    ws.addRow(['', 'Final Total', ...f.columns.map(([col]) => sum(col))])
    ws.getColumn(1).width = 20
    ws.getColumn(2).width = 34
    f.columns.forEach((_, i) => { ws.getColumn(3 + i).width = 18; ws.getColumn(3 + i).numFmt = '#,##0.00' })
    out[key] = { name: f.name, buffer: Buffer.from(await wb.xlsx.writeBuffer()) }
  }
  return out
}

// The upload as the console would read it, with the amount column the card
// names (the console guesses it; the presenter checks it).
const uploadFor = async (files, action) => {
  const f = files[action.file]
  const grid = await readGrid(f.name, f.buffer)
  const mapping = guessMapping(grid, accountTest(cfg.ledger))
  const col = grid[mapping.header].findIndex((v) => String(v ?? '').trim() === action.column)
  if (col < 0) throw new Error(`${f.name}: no column "${action.column}"`)
  return { grid, mapping: { ...mapping, amount: col }, guessed: mapping.amount === col }
}

// Play the script into a year folder through the store. Throws when the
// console does not behave as the script says.
export const runDemo = async (instance, script, dir, { log = () => {} } = {}) => {
  await use(instance)
  const files = await makeFiles(instance, script)
  const year = await openYear(instance, dir, cfg)
  const keys = {}
  let clock = 0
  const at = (date) => `${date}T${String(8 + Math.floor(clock / 60)).padStart(2, '0')}:${String(clock++ % 60).padStart(2, '0')}:00-04:00`
  const fail = (scene, a, msg) => { throw new Error(`${scene.date} ${a.do} ${a.type ?? ''} (${a.who ?? ''}): ${msg}`) }
  const openUpdate = async () => (await year.updates()).find((u) => u.status === 'awaiting')
  for (const scene of script.scenes) {
    clock = 0
    for (const a of scene.actions) {
      const when = at(scene.date)
      if (a.do === 'reset') {
        await rm(dir, { recursive: true, force: true })
        await mkdir(dir, { recursive: true })
        await cp(join(instance, script.start), dir, { recursive: true })
      } else if (a.do === 'setup') {
        const keys = (await year.calendar()).filter((it) => it.announce && !it.ifFails).map((it) => it.key)
        const r = await year.setupYear({ by: a.who, keys, date: scene.date, at: when })
        if (r.problems) fail(scene, a, r.problems.join(' '))
        log(`${scene.date} ${a.who}: set up the year (${r.events.length} announcements)`)
      } else if (a.do === 'record') {
        const plan = isAnnouncement(a.type) ? a.plan : undefined
        const upload = a.file ? await uploadFor(files, a) : undefined
        if (a.first) {
          const r = await year.record({ type: a.type, answers: { ...a.answers, ...a.first.answers }, by: a.who, upload, at: when })
          if (!r.problems?.some((p) => new RegExp(a.first.says, 'i').test(p))) fail(scene, a, `expected a problem like /${a.first.says}/, got ${JSON.stringify(r.problems ?? 'saved')}`)
        }
        const r = await year.record({ type: a.type, answers: a.answers, by: a.who, upload, at: when, plan })
        if (r.problems) fail(scene, a, r.problems.join(' '))
        if (a.warns && !r.event.warnings.some((w) => new RegExp(a.warns).test(w))) fail(scene, a, `expected a warning like /${a.warns}/`)
        if (!a.warns && r.event.warnings.length) fail(scene, a, `unexpected warning: ${r.event.warnings.join(' ')}`)
        if (a.key) keys[a.key] = r.event.id
        if (a.banner) await year.postBanner(r.event.id, a.who, when)
        log(`${scene.date} ${a.who}: ${TYPES[a.type].label}`)
      } else if (a.do === 'correct') {
        const id = keys[a.ref]
        const r = await year.correct({ eventId: id, answers: a.answers, by: a.who, at: when })
        if (r.problems) fail(scene, a, r.problems.join(' '))
        if (!!a.published !== !!r.event.replaces) fail(scene, a, a.published ? 'expected a replacement' : 'expected an in-place correction')
        keys[a.ref] = r.event.id
        log(`${scene.date} ${a.who}: corrected ${a.ref}`)
      } else if (a.do === 'prepare') {
        const r = await year.prepare({ by: a.who, note: a.note ?? '', at: when })
        if (r.problems) fail(scene, a, r.problems.join(' '))
        log(`${scene.date} ${a.who}: sent ${r.update.events.length} steps for approval`)
      } else if (a.do === 'approve' || a.do === 'sendBack') {
        const u = await openUpdate()
        if (!u) fail(scene, a, 'no update is waiting')
        const r = a.do === 'approve'
          ? await year.approve({ updateId: u.id, by: a.who, at: when })
          : await year.sendBack({ updateId: u.id, by: a.who, comment: a.comment, at: when })
        if (r.problems) fail(scene, a, r.problems.join(' '))
        log(`${scene.date} ${a.who}: ${a.do === 'approve' ? `approved${r.update.emergency ? ' (emergency)' : ''}` : 'sent back'}`)
      }
    }
  }
  return { year, keys }
}

// ---------- the demo page ----------

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const longDate = (iso) => { const [y, m, d] = iso.split('-').map(Number); return `${MONTHS[m - 1]} ${d}, ${y}` }
const typed = (iso) => { const [y, m, d] = iso.split('-'); return `${m}/${d}/${y}` }
const copy = (v) => `<button type="button" class="copy" data-copy="${esc(v)}" aria-label="Copy">Copy</button>`
const who = (name) => `<span class="who">${esc(name)}</span>`
const titleOf = (name) => cfg.people.people.find((p) => p.name === name)?.title ?? ''
// Is this person's approval noted (an emergency approval, say)?
const flagged = (name) => evaluate(ruleFor(cfg.workflow), [{ by: name }], cfg.people, '9999-12-31').flags.length > 0

// A document to cite: chosen from the list if cited before, else typed.
const docItem = (d, seen) => (seen.has(d.url)
  ? `<li>Choose “${esc(d.title)}” from <em>Choose a document already cited</em>.</li>`
  : `<li>${esc(d.title)} ${copy(d.title)}<br><code class="url">${esc(d.url)}</code> ${copy(d.url)}</li>`)
const docList = (docs, seen) => {
  const typedCount = docs.filter((d) => !seen.has(d.url)).length
  return `<ol class="docs">${docs.map((d) => docItem(d, seen)).join('')}</ol>${typedCount > 1 ? '<span class="meta">Use “Add another document” for each one typed after the first.</span>' : ''}`
}

// One answer as the person enters it. ctx: { today, seen } (documents cited so far).
const answerRow = (q, v, ctx) => {
  if (q.kind === 'choice') return `<tr><th>${esc(q.label)}</th><td>Choose “${esc(q.options.find(([k]) => k === v)?.[1] ?? v)}”</td></tr>`
  if (q.kind === 'date') {
    return q.id === 'date' && v === ctx.today
      ? `<tr><th>${esc(q.label)}</th><td>Already filled in: today, <code>${typed(v)}</code></td></tr>`
      : `<tr><th>${esc(q.label)}</th><td><code>${typed(v)}</code> <span class="meta">(${longDate(v)})</span></td></tr>`
  }
  if (q.kind === 'links') return `<tr><th>${esc(q.label)}</th><td>${docList(v, ctx.seen)}</td></tr>`
  return `<tr><th>${esc(q.label)}</th><td><code>${esc(v)}</code> ${copy(v)}</td></tr>`
}
const blankish = (v) => v === undefined || v === '' || (Array.isArray(v) && !v.length)
// The answers to give. With prefill (a form the calendar fills in), only
// what to change, add or clear; what is already right is listed in a line.
const answerTable = (type, answers, ctx, prefill) => {
  const qs = TYPES[type].questions.filter((q) => applies(q, answers))
  if (!prefill) return `<table class="answers">${qs.filter((q) => !blankish(answers[q.id])).map((q) => answerRow(q, answers[q.id], ctx)).join('')}</table>`
  const kept = [], rows = []
  for (const q of qs) {
    const v = answers[q.id], pv = prefill[q.id]
    if (q.kind === 'links') {
      const had = new Set((pv ?? []).map((d) => d.url))
      const add = (v ?? []).filter((d) => !had.has(d.url))
      if ((pv ?? []).length) kept.push(q.label)
      if (add.length) rows.push(`<tr><th>${esc(q.label)}: add</th><td>${docList(add, ctx.seen)}</td></tr>`)
    } else if ((v ?? '') === (pv ?? '')) {
      if (!blankish(v)) kept.push(q.label)
    } else if (blankish(v)) {
      rows.push(`<tr><th>${esc(q.label)}</th><td>Clear it (leave it empty)</td></tr>`)
    } else rows.push(answerRow(q, v, ctx))
  }
  return `${kept.length ? `<p class="meta">Already filled in: ${kept.map(esc).join('; ')}.</p>` : ''}${rows.length ? `<table class="answers">${rows.join('')}</table>` : ''}`
}
// What a correction changes, question by question, and documents it adds.
const changes = (type, before, after, ctx) => {
  const fields = TYPES[type].questions
    .filter((q) => q.kind !== 'links' && (before[q.id] ?? '') !== (after[q.id] ?? ''))
    .map((q) => `<li>${esc(q.label)}: <code>${esc(before[q.id] ?? '')}</code> → <code>${esc(after[q.id] ?? '')}</code> ${copy(after[q.id] ?? '')}</li>`)
  const had = new Set((before.documents ?? []).map((d) => d.url))
  const added = (after.documents ?? []).filter((d) => !had.has(d.url))
  return [...fields, added.length ? `<li>Add ${added.length === 1 ? 'this document' : 'these documents'}:${docList(added, ctx.seen)}</li>` : ''].join('')
}

const actionHtml = (a, script, files, recorded, ctx) => {
  const extra = `${a.note ? `<p class="note">${esc(a.note)}</p>` : ''}${a.staged ? `<p class="staged"><strong>Demo only:</strong> ${esc(a.staged)}</p>` : ''}`
  if (a.do === 'setup') return `<li class="act"><p>${who(a.who)} In <em>This year's calendar</em>, keep every item ticked and choose <b>Set up the year</b>.</p>${extra}</li>`
  if (a.do === 'reset') return `<li class="act reset"><p>${esc(a.text)}</p><button type="button" class="reset-year" hidden>Reset to an empty year</button><span class="reset-status meta"></span></li>`
  if (a.do === 'look') return `<li class="act look"><p>${esc(a.text)}</p><p><a href="/${a.where === 'site' ? 'site' : 'preview'}/index.html" target="site">${a.where === 'site' ? 'See the published site' : 'See the preview'}</a></p></li>`
  if (a.do === 'prepare') return `<li class="act"><p>${who(a.who)} Under <em>Updates to the published site</em>${a.note ? ', type the note for the approver' : ''}, then choose <b>Send for approval</b>.</p>${a.note ? `<table class="answers"><tr><th>Note for the approver</th><td><code>${esc(a.note)}</code> ${copy(a.note)}</td></tr></table>` : ''}</li>`
  if (a.do === 'approve') {
    const emergency = flagged(a.who)
    return `<li class="act"><p>${who(a.who)} Open the update waiting for approval, look at the preview, and choose <b>Approve and publish</b>.</p>${emergency ? '<p class="note">An emergency approval: the console says so before you approve, and the record notes it.</p>' : ''}${a.note ? `<p class="note">${esc(a.note)}</p>` : ''}</li>`
  }
  if (a.do === 'sendBack') return `<li class="act"><p>${who(a.who)} Open the update, and under <em>Or send it back with a comment</em> type the comment; choose <b>Send back</b>.</p><table class="answers"><tr><th>Comment</th><td><code>${esc(a.comment)}</code> ${copy(a.comment)}</td></tr></table>${extra}</li>`
  if (a.do === 'correct') {
    const orig = recorded[a.ref]
    return `<li class="act"><p>${who(a.who)} ${a.published ? 'Under <em>Updates</em>, open <em>Published steps</em>; beside' : 'Under <em>Updates</em>, beside'} “${esc(TYPES[orig.type].label)}” (${longDate(orig.answers.date)}), choose <b>${a.published ? 'Correct this step' : 'Edit this step'}</b>.</p><ul class="changes">${changes(orig.type, orig.answers, a.answers, ctx)}</ul><p>Then <b>${a.published ? 'Save the correction' : 'Save the changes'}</b>.${a.published ? ' It is a new step: it replaces the published one once approved.' : ''}</p>${extra}</li>`
  }
  // record
  const t = TYPES[a.type]
  const f = a.file ? files[a.file] : null
  const firstQ = a.first ? Object.keys(a.first.answers).map((id) => t.questions.find((q) => q.id === id)) : []
  const item = a.plan ? ctx.plan[a.plan] : null
  const prefill = !item ? null : isAnnouncement(a.type)
    ? { ...(ctx.latest[a.plan] ?? item.announce), date: ctx.today }
    : { date: ctx.today, ...(item.record.kind ? { kind: item.record.kind } : {}) }
  const start = !item
    ? `Under <em>Record an event</em>, choose <b>${esc(t.label)}</b>.`
    : `In <em>This year's calendar</em>, beside “${esc(item.label)}”, choose <b>${isAnnouncement(a.type) ? (ctx.latest[a.plan] ? 'Add details' : 'Announce') : 'It happened: record it'}</b>. The form starts filled in.`
  return `<li class="act"><p>${who(a.who)} ${start}</p>
${f ? `<p class="file">Spreadsheet: <a download="${esc(f.name)}" href="data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${f.buffer.toString('base64')}">${esc(f.name)}</a>. Download it, then choose it under <em>The budget spreadsheet</em>. Check that <em>Amount for this version</em> is “${esc(a.column)}”.</p>` : ''}
${answerTable(a.type, a.answers, ctx, prefill)}
${a.first ? `<p class="mistake"><strong>First, the mistake:</strong> ${firstQ.map((q) => `${esc(q.label)}: <code>${esc(a.first.answers[q.id]) || '(leave it empty)'}</code>`).join('; ')}. Choose <b>Save</b>; the console refuses. ${esc(a.first.note ?? '')} Then fix it as above and save again.</p>` : ''}
${a.warnNote ? `<p class="note">${esc(a.warnNote)}</p>` : ''}
<p>Choose <b>Save</b>.${a.banner ? ' Then <b>Post the banner</b>.' : t.noBanner ? '' : ' Then <b>Not now</b> (no banner).'}</p>${extra}</li>`
}

export const page = async (instance, script) => {
  await use(instance)
  const files = await makeFiles(instance, script)
  const recorded = {}
  const seen = new Set()
  const plan = Object.fromEntries((cfg.calendar ? planYear(cfg.calendar, script.year) : []).map((it) => [it.key, it]))
  const latest = {}
  const scenes = script.scenes.map((s, i) => {
    const ctx = { today: s.date, seen, plan, latest }
    const acts = s.actions.map((a) => {
      const html = actionHtml(a, script, files, recorded, ctx)
      if (a.do === 'setup') for (const it of Object.values(plan)) if (it.announce && !it.ifFails) latest[it.key] = { ...it.announce, date: s.date }
      if (a.do === 'record' && a.key) recorded[a.key] = a
      if (a.do === 'record' && isAnnouncement(a.type) && a.plan) latest[a.plan] = a.answers
      if (a.do === 'correct' && isAnnouncement(recorded[a.ref]?.type) && recorded[a.ref].plan) latest[recorded[a.ref].plan] = a.answers
      if (a.do === 'correct') recorded[a.ref] = { ...recorded[a.ref], answers: a.answers }
      for (const d of a.answers?.documents ?? []) seen.add(d.url)
      return html
    }).join('\n')
    return `<section class="scene" id="s${i + 1}">
<h2><label><input type="checkbox" class="done" data-scene="${i + 1}"> <span class="num">${i + 1}</span> ${esc(longDate(s.date))}: ${esc(s.title)}</label></h2>
<p class="today">Set <em>Today</em> to <code>${typed(s.date)}</code> ${copy(typed(s.date))}</p>
${s.staged ? `<p class="staged"><strong>Demo only:</strong> ${esc(s.staged)}</p>` : ''}
<ol class="acts">${acts}</ol>
</section>`
  }).join('\n')
  const people = [...new Set(script.scenes.flatMap((s) => s.actions.map((a) => a.who)).filter(Boolean))]
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Demo: ${esc(script.title)} | Budget console</title>
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="icon" href="/favicon.svg" type="image/svg+xml">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="stylesheet" href="app.css">
<style>
.demo h2 { font: 600 18px var(--head); color: var(--ink); margin: 0 0 8px; }
.demo .scene { background: var(--white); border: 1px solid var(--rule); border-radius: var(--radius); padding: 14px 20px; margin: 18px 0; }
.demo .scene:has(.done:checked) { opacity: 0.55; }
.demo .num { display: inline-block; min-width: 26px; height: 26px; border-radius: 13px; background: var(--accent, var(--red)); color: var(--white); text-align: center; font: 700 14px/26px var(--font); margin-right: 4px; }
.demo .acts { padding-left: 20px; }
.demo .act { margin: 10px 0 16px; }
.demo .who { display: inline-block; background: var(--panel); border: 1px solid var(--rule); border-radius: 12px; padding: 0 10px; font-weight: 700; color: var(--ink); margin-right: 4px; }
.demo table.answers { border-collapse: collapse; font-size: 14px; width: 100%; margin: 6px 0; }
.demo table.answers th { text-align: left; font-weight: 600; color: var(--ink); width: 38%; padding: 5px 8px 5px 0; vertical-align: top; border-bottom: 1px solid var(--rule); }
.demo table.answers td { padding: 5px 0; border-bottom: 1px solid var(--rule); }
.demo code { background: var(--panel); padding: 1px 5px; border-radius: 3px; font-size: 13px; }
.demo code.url { word-break: break-all; }
.demo ol.docs { margin: 0; padding-left: 18px; }
.demo button.copy { padding: 1px 8px; font-size: 12px; background: var(--white); color: var(--link); border-color: var(--link); }
.demo button.copy.ok { background: var(--link); color: var(--white); }
.demo .note { background: var(--accent-tint, var(--red-tint)); padding: 6px 10px; border-radius: var(--radius); font-size: 14px; }
.demo .staged { background: var(--practice); padding: 6px 10px; border-radius: var(--radius); font-size: 14px; }
.demo .mistake { border-left: 4px solid var(--bad); padding-left: 10px; }
.demo p.today { margin: 4px 0 8px; font-size: 14px; color: var(--muted); }
.demo .intro { background: var(--white); border: 1px solid var(--rule); border-radius: var(--radius); padding: 14px 20px; margin-top: 20px; }
</style>
</head>
<body>
<header class="top"><div class="wrap"><h1>Demo: ${esc(script.title)}</h1><a class="back" href="/" target="console">Open the console</a></div></header>
<main class="wrap demo">
<div class="intro">
<p>${esc(script.intro)}</p>
<p class="meta">People in this demo: ${people.map((p) => `${esc(p)} (${esc(titleOf(p))})`).join(', ')}. Open the console in a second window beside this one. Tick a card when it is done. Each spreadsheet is part of this page; nothing else is needed.</p>
</div>
${scenes}
</main>
<script>
for (const b of document.querySelectorAll('button.copy')) b.addEventListener('click', async () => {
  await navigator.clipboard.writeText(b.dataset.copy)
  b.classList.add('ok'); b.textContent = 'Copied'
  setTimeout(() => { b.classList.remove('ok'); b.textContent = 'Copy' }, 1200)
})
const KEY = 'demo-${esc(script.year)}'
const done = JSON.parse(localStorage.getItem(KEY) ?? '[]')
for (const c of document.querySelectorAll('input.done')) {
  c.checked = done.includes(c.dataset.scene)
  c.addEventListener('change', () => {
    const now = [...document.querySelectorAll('input.done:checked')].map((x) => x.dataset.scene)
    localStorage.setItem(KEY, JSON.stringify(now))
  })
}
// Reset works when the console runs with --demo.
fetch('/api/demo').then((r) => (r.ok ? r.json() : null)).then((d) => {
  if (!d?.enabled) return
  for (const b of document.querySelectorAll('button.reset-year')) {
    b.hidden = false
    b.addEventListener('click', async () => {
      if (!confirm('Erase everything recorded in the practice year and start again?')) return
      const s = b.nextElementSibling
      s.textContent = ' Resetting…'
      const r = await fetch('/api/demo/reset', { method: 'POST' }).then((x) => x.json())
      s.textContent = r.problems ? ' ' + r.problems.join(' ') : ' Done: the year is empty.'
      localStorage.removeItem(KEY)
      for (const c of document.querySelectorAll('input.done')) c.checked = false
    })
  }
}).catch(() => {})
</script>
</body>
</html>
`
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args.splice(i, 2)[1] : undefined }
  const out = flag('--out')
  const [inst, cmd = 'page', path = 'demo/2025-26.json'] = args
  const instance = resolve(inst)
  const script = await readScript(join(instance, path))
  if (cmd === 'page') {
    await mkdir(join(instance, 'console'), { recursive: true })
    await writeFile(join(instance, 'console', 'demo.html'), await page(instance, script))
    console.log(`wrote ${join(instance, 'console', 'demo.html')}`)
  } else {
    const dir = resolve(out ?? join(instance, 'work', 'demo', script.year))
    await runDemo(instance, script, dir, { log: console.log })
    console.log(`played into ${dir}`)
  }
}
