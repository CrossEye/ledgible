// HTML tables: the budget's own tables (ledger stages, built by the
// directives), and transcribed tables in the RHAM schema. Pure functions.

import { esc, signed } from './format.js'

// ---------- ledger tables (built by directives) ----------

export const num = (v, cls = '') => `<td class="num ${cls}">${v}</td>`
export const changeCell = (cents) => num(cents ? signed(cents) : '&ndash;')

// Color marks the kind of number, by column: k-prior for earlier adopted
// budgets, k-year for this year's steps, k-change for changes. `kinds` has
// one entry per column (null for none); rows whose cells span columns
// (group headings) are left alone.
export const colorize = (html, kinds) => html.replace(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/g, (row, attrs, cells) => {
  if (/colspan/.test(cells)) return row
  let i = 0
  const out = cells.replace(/<(th|td)\b([^>]*)>/g, (tag, name, rest) => {
    const k = kinds[i++]
    if (!k || /\bk-(prior|year|change)\b/.test(rest)) return tag
    return /class="/.test(rest) ? `<${name}${rest.replace(/class="/, `class="${k} `)}>` : `<${name}${rest} class="${k}">`
  })
  return `<tr${attrs}>${out}</tr>`
})

// The wrapper scrolls a wide table sideways, so it can take the keyboard's
// focus and is named by the caption.
export const table = ({ caption, head, rows, cls = '', kinds = [] }) => colorize(`
<div class="table-wrap" tabindex="0" role="region" aria-label="${String(caption).replace(/<[^>]+>/g, '').replace(/"/g, '&quot;')}"><table class="${cls}">
<caption>${caption}</caption>
<thead><tr>${head.map((h, i) => `<th scope="col"${i ? ' class="num"' : ''}>${h}</th>`).join('')}</tr></thead>
${rows}
</table></div>
`, kinds)

// ---------- transcribed tables ----------
//
// A table set is a JSON file { "tables": [...] } (an instance's
// data/tables/<set>.json). A table:
//
//   { "id": "object-summary", "title": "...", "date": "2026-01-26" or
//     "stage": "<stage id>", "source": { "doc", "page", "url"? } or a list,
//     "unit": "dollars",
//     "columns": [{ "key": "label", "title": "..." },
//                 { "key": "fy27", "title": "2026-27 Proposed", "kind": "proposed" }, ...],
//     "rows": [{ "label": "...", "fy27": 20358199 },
//              { "label": "Total", "type": "total", "fy27": 34539588 }],
//     "notes": ["..."], "checked": ["..."] }
//
// A table that grows over the year dates its rows and columns: a row or
// column with a "date" shows from the morning after it (year.js tableAt).
//
// Column kinds: actual, current, proposed, change, percent, count (or none
// for text). Row types: item (default), group (a heading), subtotal,
// total. Numbers are plain: dollars as numbers, percents as 4.28, blanks
// null. "Never silently fix a number": a correction or doubt is a note.

export const KINDS = ['actual', 'current', 'proposed', 'change', 'percent', 'count']
export const ROW_TYPES = ['item', 'group', 'subtotal', 'total']

// Problems with a table's shape, each a sentence: these stop the build.
// Rows may carry keys that are not shown as columns (an account code, a
// date). Sums that do not add up are not problems (a printed book rounds
// its lines, and a transcription keeps what is printed): see sumFindings.
export const validateTable = (t) => {
  const where = `table ${t.id ?? '(no id)'}`
  const problems = []
  if (!t.id || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(t.id)) problems.push(`${where}: the id must be kebab-case`)
  if (!t.title) problems.push(`${where}: no title`)
  if (!Array.isArray(t.columns) || !t.columns.length) return [...problems, `${where}: no columns`]
  if (!Array.isArray(t.rows)) return [...problems, `${where}: no rows`]
  const keys = new Set()
  for (const c of t.columns) {
    if (!c.key || !c.title) problems.push(`${where}: every column needs a key and a title`)
    if (keys.has(c.key)) problems.push(`${where}: two columns have the key "${c.key}"`)
    keys.add(c.key)
    if (c.kind && !KINDS.includes(c.kind)) problems.push(`${where}: column ${c.key} has an unknown kind "${c.kind}"`)
  }
  const numeric = t.columns.filter((c) => c.kind)
  t.rows.forEach((r, i) => {
    const at = `${where}, row ${i + 1}${r[t.columns[0].key] ? ` (${r[t.columns[0].key]})` : ''}`
    if (r.type && !ROW_TYPES.includes(r.type)) problems.push(`${at}: unknown row type "${r.type}"`)
    for (const c of numeric) if (r[c.key] != null && typeof r[c.key] !== 'number') problems.push(`${at}: ${c.key} is not a number`)
  })
  return problems
}

// Sums that do not add up, as findings for a person to look at (and record
// in the table's notes or the checks ledger), never to fix: item rows
// should add to each subtotal since the last group or subtotal, and items
// (or the subtotals, if any) to the total. A difference of no more than
// `tolerance` is ignored; by default a table's own "tolerance", else a cent.
export const sumFindings = (t, { tolerance = t.tolerance ?? 0.01 } = {}) => {
  const label = t.columns[0].key
  const sums = t.columns.filter((c) => c.kind && c.kind !== 'percent')
  const noted = (r) => (t.notes ?? []).some((n) => String(r[label] ?? '').length > 2 && n.includes(String(r[label])))
  const out = []
  const check = (r, parts, what) => {
    if (noted(r)) return
    for (const c of sums) {
      if (r[c.key] == null || parts.every((p) => p[c.key] == null)) continue
      const sum = parts.reduce((s, p) => s + (p[c.key] ?? 0), 0)
      if (Math.abs(sum - r[c.key]) > tolerance) out.push({ table: t.id, row: r[label] ?? `(${what})`, column: c.key, printed: r[c.key], sum: Math.round(sum * 100) / 100, text: `table ${t.id}: ${what} "${r[label] ?? ''}" ${c.key} is ${r[c.key]}, but its rows add to ${Math.round(sum * 100) / 100}` })
    }
  }
  let items = [], subtotals = [], allItems = []
  for (const r of t.rows) {
    const type = r.type ?? 'item'
    if (type === 'item') { items.push(r); allItems.push(r) }
    else if (type === 'group') items = []
    else if (type === 'subtotal') { if (items.length) check(r, items, 'subtotal'); subtotals.push(r); items = [] }
    else if (type === 'total') { check(r, subtotals.length ? subtotals : allItems, 'total'); items = []; subtotals = []; allItems = [] }
  }
  return out
}

// A set's tables, checked; every problem in one error.
export const checkTableSet = (set, name) => {
  const problems = []
  const ids = new Set()
  for (const t of set.tables ?? []) {
    if (ids.has(t.id)) problems.push(`table ${t.id}: two tables have this id`)
    ids.add(t.id)
    problems.push(...validateTable(t))
  }
  if (problems.length) throw new Error(`tables ${name}: ${problems.length} problem${problems.length > 1 ? 's' : ''}:\n  ${problems.join('\n  ')}`)
  return set
}

const MONEY = new Set(['actual', 'current', 'proposed', 'change'])
const commas = (n, digits = 0) => Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
const decimals = (n) => (Number.isInteger(n) ? 0 : Math.min(2, String(n).split('.')[1].length))

export const formatCell = (value, kind) =>
  value == null || value === '' ? '&ndash;'
    : typeof value !== 'number' ? esc(value)
      : kind === 'percent' ? `${value < 0 ? '&minus;' : ''}${commas(value, 2)}%`
        : MONEY.has(kind) ? (value < 0 ? `(${commas(value, decimals(value))})` : commas(value, decimals(value)))
          : kind === 'count' ? `${value < 0 ? '&minus;' : ''}${commas(value, decimals(value))}`
            : esc(value)

// Some of a table's columns (cols: "label,fy26,fy27") and rows (rows: "3-8").
export const pickTable = (t, { cols, rows } = {}) => {
  const columns = cols ? cols.split(',').map((k) => t.columns.find((c) => c.key === k)).filter(Boolean) : t.columns
  const [from, to] = rows ? rows.split('-').map(Number) : [1, t.rows.length]
  return { ...t, columns, rows: t.rows.slice(from - 1, to ?? from) }
}

const isNumeric = (t, c) => !!c.kind || t.rows.every((r) => r[c.key] == null || typeof r[c.key] === 'number')

// A transcribed table as a figure: title, the table, its source, download
// links (HTML, already made) and notes.
export const renderTable = (t, { title, caption, notes = true } = {}, links = '') => {
  const heading = title ?? t.title
  const head = t.columns.map((c) => `<th scope="col" class="${c.kind ? `k-${c.kind}` : ''}${isNumeric(t, c) ? ' num' : ''}">${esc(c.title)}</th>`).join('')
  const body = t.rows.map((r) => {
    const type = r.type ?? 'item'
    const hasValues = t.columns.slice(1).some((c) => r[c.key] != null)
    if (type === 'group' && !hasValues) return `<tr class="r-group"><th scope="rowgroup" colspan="${t.columns.length}">${esc(r[t.columns[0].key] ?? '')}</th></tr>`
    return `<tr class="r-${type}${r.highlight ? ' r-highlight' : ''}">${t.columns.map((c, i) => {
      const cls = [c.kind && `k-${c.kind}`, isNumeric(t, c) && 'num', typeof r[c.key] === 'number' && r[c.key] < 0 && 'neg'].filter(Boolean).join(' ')
      const tag = i === 0 ? 'th' : 'td'
      return `<${tag}${i === 0 ? ' scope="row"' : ''} class="${cls}">${formatCell(r[c.key], c.kind)}</${tag}>`
    }).join('')}</tr>`
  }).join('\n')
  const sources = [t.source ?? []].flat().filter((s) => s.doc)
  const src = (s) => `${s.url ? `<a href="${esc(s.url)}">${esc(s.doc)}</a>` : esc(s.doc)}${s.page ? `, p. ${esc(s.page)}` : ''}`
  const source = sources.length ? `Source${sources.length > 1 ? 's' : ''}: ${sources.map(src).join('; ')}.` : ''
  const noteList = notes && (t.notes ?? []).length
    ? `<details class="table-notes"><summary>Notes on this table</summary><ul>${t.notes.map((n) => `<li>${esc(n)}</li>`).join('')}</ul></details>` : ''
  return `<figure class="data-table${t.rows.length > 25 ? ' long' : ''}" id="t-${esc(t.id)}">
  <figcaption><span class="t-title">${esc(heading)}</span>${caption ? `<span class="t-caption">${esc(caption)}</span>` : ''}</figcaption>
  <div class="t-scroll" tabindex="0" role="region" aria-label="${esc(heading)}"><table class="dt">
    <thead><tr>${head}</tr></thead>
    <tbody>
${body}
    </tbody>
  </table></div>
  <footer class="t-foot"><span class="t-source">${source}</span>${links}</footer>
  ${noteList}
</figure>`
}

// ---------- tables from sheets ----------

// A table from a sheet (a grid of rows): the first non-empty row is the
// heading. A heading may end with its column kind in brackets ("2026-27
// Proposed [proposed]"); a column headed "type" gives row types; a row
// whose first cell is "Total" is a total. Numbers are read as numbers
// ("$1,234", "(1,234)" and "4.5%" too); empty cells are null.
const toNumber = (v) => {
  if (typeof v === 'number') return v
  let s = String(v ?? '').trim().replace(/[$,\s]/g, '').replace(/%$/, '')
  if (s === '' || s === '-' || s === '–') return null
  const neg = /^\(.*\)$/.test(s)
  if (neg) s = s.slice(1, -1)
  return /^-?\d+(\.\d+)?$/.test(s) ? (neg ? -1 : 1) * Number(s) : undefined
}
const keyOf = (title, i) => (i === 0 ? 'label' : title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `col${i}`)

export const gridTable = (grid, { id, title } = {}) => {
  const rows = grid.filter((r) => r.some((v) => String(v ?? '').trim() !== ''))
  const [head, ...body] = rows
  const typeAt = head.findIndex((h) => String(h).trim().toLowerCase() === 'type')
  const columns = head.map((h, i) => {
    const m = String(h ?? '').trim().match(/^(.*?)\s*\[(\w+)\]$/)
    return { key: keyOf(m ? m[1] : String(h ?? '').trim(), i), title: m ? m[1] : String(h ?? '').trim(), ...(m ? { kind: m[2] } : {}) }
  }).filter((_, i) => i !== typeAt)
  const keys = new Set()
  for (const c of columns) { while (keys.has(c.key)) c.key += '-2'; keys.add(c.key) }
  const cells = (r) => r.filter((_, i) => i !== typeAt)
  return {
    id, title,
    columns,
    rows: body.map((r) => {
      const row = Object.fromEntries(columns.map((c, i) => {
        const v = cells(r)[i]
        const n = toNumber(v)
        return [c.key, c.kind ? (n === undefined ? v : n) : i === 0 ? String(v ?? '').trim() : n ?? (String(v ?? '').trim() || null)]
      }))
      const type = typeAt >= 0 ? String(r[typeAt] ?? '').trim() : /^total\b/i.test(row.label) ? 'total' : ''
      return type && type !== 'item' ? { ...row, type } : row
    }),
  }
}

// ---------- downloads ----------

const csvCell = (v) => (v == null ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v))

export const tableCsv = (t) =>
  `${[t.columns.map((c) => c.title), ...t.rows.map((r) => t.columns.map((c) => r[c.key]))].map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`

// A short, stable hash of any JSON value (FNV-1a), for file names that
// change only when the content does.
export const hashOf = (value) => {
  let h = 0x811c9dc5
  for (const ch of JSON.stringify(value)) {
    h ^= ch.codePointAt(0)
    h = Math.imul(h, 0x01000193) >>> 0
  }
  return h.toString(16).padStart(8, '0')
}
