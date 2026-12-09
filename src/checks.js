// The checks ledger: every reconciliation of a figure, kept and published,
// so that "never silently fix a number" is something readers can see. An
// instance's data/checks.json:
//
//   { "checks": [{ "id": "stage-totals", "date": "2026-04-07",
//                  "claim": "...", "computed": "...", "outcome": "...",
//                  "status": "reconciled",
//                  "sources": ["table:stages#levy-2026-27-final", "source:pk0211",
//                              { "title": "...", "url": "https://..." }] }] }
//
// Status: reconciled (checked and agrees), resolved (a difference,
// explained), discrepancy (a difference that stands), unresolved (an open
// question). Sources are public only: a table, one of the year's sources,
// or a link. A check shows once everything it refers to is public (its
// tables and sources, as known on the view's date), and not before its own
// date, if it has one. Pure functions.

import { esc, longDate } from './format.js'

export const STATUSES = ['discrepancy', 'unresolved', 'resolved', 'reconciled']
const HEADINGS = { discrepancy: 'Differences found', unresolved: 'Open questions', resolved: 'Differences explained', reconciled: 'Checked and in agreement' }

export const checkLedger = (ledger, name = 'checks.json') => {
  const problems = []
  const ids = new Set()
  for (const c of ledger.checks ?? []) {
    const at = `check ${c.id ?? '(no id)'}`
    if (!c.id) problems.push(`${at}: no id`)
    if (ids.has(c.id)) problems.push(`${at}: two checks have this id`)
    ids.add(c.id)
    for (const k of ['claim', 'outcome']) if (!c[k]) problems.push(`${at}: no ${k}`)
    if (!STATUSES.includes(c.status)) problems.push(`${at}: status must be one of ${STATUSES.join(', ')}`)
    for (const s of c.sources ?? []) {
      const ok = typeof s === 'object' ? !!(s.title && /^https?:\/\//.test(s.url ?? '')) : /^(table:[\w-]+#[\w-]+|source:[\w-]+)$/.test(s)
      if (!ok) problems.push(`${at}: source ${JSON.stringify(s)} is not a table, a source of the year, or a link`)
    }
  }
  if (problems.length) throw new Error(`${name}:\n  ${problems.join('\n  ')}`)
  return ledger.checks ?? []
}

// The checks known on the view's date.
export const knownChecks = (y) => (y.checks ?? []).filter((k) => (!k.date || k.date < y.at) && (k.sources ?? []).every((s) => {
  if (typeof s === 'object') return true
  const [kind, ref] = [s.slice(0, s.indexOf(':')), s.slice(s.indexOf(':') + 1)]
  if (kind === 'source') return !!y.sources?.[ref]
  const [set, id] = ref.split('#')
  return !!y.tables?.[set]?.some((t) => t.id === id)
}))

// [[checks]]: the ledger as known on the view's date, by status.
export const checksDirective = (c) => {
  const list = knownChecks(c.y)
  if (!list.length) return '<p class="meta">No checks yet.</p>'
  const headings = { ...HEADINGS, ...(c.site.text?.checkStatus ?? {}) }
  const src = (s) => {
    if (typeof s === 'object') return c.link(s)
    const [kind, ref] = [s.slice(0, s.indexOf(':')), s.slice(s.indexOf(':') + 1)]
    if (kind === 'source') return c.src(ref)
    const [set, id] = ref.split('#')
    const t = c.y.tables?.[set]?.find((x) => x.id === id)
    return t ? esc(t.title) : ''
  }
  return STATUSES.filter((st) => list.some((k) => k.status === st)).map((st) => `<h3>${esc(headings[st])}</h3>
<ul class="checks ${st}">${list.filter((k) => k.status === st).map((k) => `<li id="check-${esc(k.id)}">
  <p class="c-claim">${esc(k.claim)}</p>
  ${k.computed ? `<p class="c-computed">${esc(k.computed)}</p>` : ''}
  <p class="c-outcome"><strong>${esc(k.outcome)}</strong>${k.date ? ` <span class="meta">(${esc(longDate(k.date))})</span>` : ''}</p>
  ${(k.sources ?? []).map(src).filter(Boolean).length ? `<p class="c-src">${(k.sources ?? []).map(src).filter(Boolean).join(' &middot; ')}</p>` : ''}
</li>`).join('\n')}</ul>`).join('\n')
}
