// The budget year as data: every account at every stage. Pure functions;
// the files are read in src/node/.
//
// A stage is a full budget (one amount per account), or a total only (a
// summary step). Accounts missing from a stage's file are zero there: an
// expenditure report may omit zero-budget accounts, so a line cut to nothing
// simply vanishes.
//
// Which rows of a file are accounts is the ledger's business: a ledger names
// an `account` pattern (a regular expression), and only rows whose account
// matches are line items. Totals, headings and the like are left out.

export const parseCsv = (text) => {
  const rows = []
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue
    const cells = []
    let cur = ''
    let quoted = false
    for (let i = 0; i < line.length; i++) {
      const ch = line[i]
      if (quoted) {
        if (ch === '"' && line[i + 1] === '"') { cur += '"'; i++ }
        else if (ch === '"') quoted = false
        else cur += ch
      } else if (ch === '"') quoted = true
      else if (ch === ',') { cells.push(cur); cur = '' }
      else cur += ch
    }
    cells.push(cur)
    rows.push(cells)
  }
  const [head, ...body] = rows
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i]])))
}

// (account) => true for a ledger's line items. Without a pattern, any
// non-blank account is a line item. A ledger may also name accounts to
// leave out ("exclude", a pattern): a report that lists revenues beside
// expenditures, say, in the same numbering.
export const accountTest = (ledger = {}) => {
  const out = ledger.exclude ? new RegExp(ledger.exclude) : null
  const re = ledger.account ? new RegExp(ledger.account) : null
  return (a) => (re ? re.test(a ?? '') : !!a && !!String(a).trim()) && !(out && out.test(String(a ?? '').trim()))
}

export const toCents = (s) => Math.round(Number(s) * 100)

// { account: cents } for one column of a transcription, line items only.
export const column = (rows, key, isAccount = accountTest()) =>
  Object.fromEntries(rows.filter((r) => isAccount(r.account)).map((r) => [r.account, toCents(r[key])]))

// A ledger may name the column its descriptions are in ("description":
// "name", say); by default, "description".
export const descriptions = (rows, isAccount = accountTest(), key = 'description') =>
  Object.fromEntries(rows.filter((r) => isAccount(r.account)).map((r) => [r.account, (r[key] ?? r.description ?? '').trim()]))

export const total = (amounts) => Object.values(amounts).reduce((a, b) => a + b, 0)

// Totals by code: codeOf(account) gives the code.
export const byCode = (codeOf) => (amounts) => {
  const out = {}
  for (const [acct, v] of Object.entries(amounts)) {
    const c = codeOf(acct)
    out[c] = (out[c] ?? 0) + v
  }
  return out
}

// Accounts whose amount differs between two stages, with the change.
export const diff = (from, to) => {
  const accounts = [...new Set([...Object.keys(from), ...Object.keys(to)])].sort()
  return accounts
    .map((account) => ({ account, from: from[account] ?? 0, to: to[account] ?? 0 }))
    .filter((d) => d.from !== d.to)
    .map((d) => ({ ...d, change: d.to - d.from }))
}

// Assemble the year from its config and the files it names (parsed rows by
// file name). `ledger` says which rows are accounts.
export const assemble = (config, files, ledger) => {
  const isAccount = accountTest(ledger)
  const desc = {}
  const stages = config.stages.map((s) => {
    // A stage without a file is a total (or totals by component) only.
    if (!s.file) return s
    const rows = files[s.file]
    if (!rows) throw new Error(`stage ${s.id}: no file ${s.file}`)
    // The first file to describe an account names it; a blank names nothing.
    for (const [a, d] of Object.entries(descriptions(rows, isAccount, ledger?.description))) if (d && !desc[a]) desc[a] = d
    return { ...s, amounts: column(rows, s.column, isAccount) }
  })
  for (const [acct, d] of Object.entries(config.descriptions ?? {})) desc[acct] = d
  const accounts = [...new Set(stages.flatMap((s) => Object.keys(s.amounts ?? {})))].sort()
  return { ...config, stages, accounts, descriptions: desc }
}

// A version or amount saved while another step holds its id (a correction
// of a published step, say) waits under `<id>@<event id>`, so the published
// site keeps the figures it has until the new step is approved.
export const WAITING = '@'
export const baseId = (id) => (typeof id === 'string' ? id.split(WAITING)[0] : id)
const isWaiting = (id) => typeof id === 'string' && id.includes(WAITING)

// The year with waiting versions and amounts in place of the ones they
// supersede, under their own ids. ok(id) chooses which: all of them for the
// draft, an update's for approval.
export const settle = (y, ok = () => true) => {
  const moving = (list) => (list ?? []).filter((s) => isWaiting(s.id) && ok(s.id))
  const replaced = new Set([...moving(y.stages), ...moving(y.summarySteps)].map((s) => baseId(s.id)))
  const move = (list) => list && list.filter((s) => !replaced.has(s.id)).map((s) => (isWaiting(s.id) && ok(s.id) ? { ...s, id: baseId(s.id) } : s))
  const fix = (id) => (isWaiting(id) && ok(id) ? baseId(id) : id)
  const events = y.events && y.events.map((e) => ({ ...e,
    ...(e.version ? { version: { ...e.version, stage: fix(e.version.stage) } } : {}),
    ...(e.step ? { step: fix(e.step) } : {}) }))
  return { ...y, stages: move(y.stages), ...(y.summarySteps ? { summarySteps: move(y.summarySteps) } : {}), ...(events ? { events } : {}) }
}

// Only approved events count (the public site); stages and steps that only
// unapproved events made are left out.
export const publishedOnly = (y) => {
  const hidden = (y.events ?? []).filter((e) => e.status !== 'published')
  const shown = new Set((y.events ?? []).filter((e) => e.status === 'published').flatMap((e) => [e.version?.stage, e.step]))
  const gone = new Set(hidden.flatMap((e) => [e.version?.stage, e.step]).filter((id) => id && !shown.has(id)))
  const stages = y.stages.filter((s) => !gone.has(s.id))
  return { ...y, stages, summarySteps: (y.summarySteps ?? []).filter((s) => !gone.has(s.id)),
    events: (y.events ?? []).filter((e) => e.status === 'published'),
    accounts: [...new Set(stages.flatMap((s) => Object.keys(s.amounts ?? {})))].sort() }
}

// A corrected step gives way to its correction.
export const withoutReplaced = (y) => ({ ...y, events: (y.events ?? []).filter((e) => !(y.events ?? []).some((f) => f.replaces === e.id)) })

// Tables uploaded through the console (data/tables-uploaded.json:
// { "uploads": [{ "set", "table", "event" }] }) join their sets once their
// event counts (published, for the public site): a table with an id already
// in the set takes its place, later uploads after earlier ones.
export const withUploads = (y) => {
  const live = new Set((y.events ?? []).map((e) => e.id))
  const tables = Object.fromEntries(Object.entries(y.tables ?? {}).map(([k, v]) => [k, [...v]]))
  for (const u of y.uploads ?? []) {
    if (!live.has(u.event)) continue
    const list = (tables[u.set] ??= [])
    const i = list.findIndex((t) => t.id === u.table.id)
    if (i >= 0) list[i] = u.table
    else list.push(u.table)
  }
  return { ...y, tables }
}

// The date a transcribed table became public: its own date, or its stage's
// (a version or step of the year). A table whose stage is not yet in the
// year is not yet public: a table may be transcribed before its step is
// recorded. tools/check-tables.mjs lists tables whose stage is unknown, to
// catch a misspelling.
export const tableDate = (y, t) => {
  if (t.date || !t.stage) return t.date
  const s = [...(y.stages ?? []), ...(y.summarySteps ?? [])].find((x) => x.id === t.stage)
  return s ? s.date : NOW
}

// A table as known on a date: a table that grows (a row for each stage, a
// column for each levy sheet) dates its rows and columns ({ "date": ... });
// only those seen so far are kept.
export const tableAt = (t, seen) => {
  if (!t.columns.some((c) => c.date) && !t.rows.some((r) => r.date)) return t
  return { ...t, columns: t.columns.filter((c) => seen(c.date)), rows: t.rows.filter((r) => seen(r.date)) }
}

// The year as known on the morning of `at` (YYYY-MM-DD): stages, steps and
// sources dated before that day. Without `at`, everything.
export const NOW = '9999-12-31'
export const viewYear = (y, at = NOW) => {
  const seen = (d) => !d || d < at
  const stages = y.stages.filter((s) => s.history || seen(s.date))
  return {
    ...y,
    at,
    stages,
    summarySteps: (y.summarySteps ?? []).filter((s) => seen(s.date)),
    townSteps: (y.townSteps ?? []).filter((t) => seen(t.date)),
    events: (y.events ?? []).filter((e) => seen(e.answers.date)),
    sources: Object.fromEntries(Object.entries(y.sources ?? {}).filter(([, s]) => seen(s.date))),
    tables: Object.fromEntries(Object.entries(y.tables ?? {}).map(([set, list]) => [set, list.filter((t) => { const d = tableDate(y, t); return d !== NOW && seen(d) }).map((t) => tableAt(t, seen))])),
    accounts: [...new Set(stages.flatMap((s) => Object.keys(s.amounts ?? {})))].sort(),
  }
}

// Every account at every stage, exact to the cent.
export const csvExport = (y) => {
  const q = (s) => (/[",]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s)
  const head = ['account', 'description', ...y.stages.map((s) => s.id)].join(',')
  const rows = y.accounts.map((a) => [a, q(y.descriptions[a] ?? ''), ...y.stages.map((s) => ((s.amounts[a] ?? 0) / 100).toFixed(2))].join(','))
  return `${head}\n${rows.join('\n')}\n`
}
