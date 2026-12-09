// Components: the parts of a year's budget that are voted on separately.
// AES has one (the school budget); RHAM two (operating, capital); the town,
// after a failed first referendum, three (town, AES, the RHAM levy). Pure
// functions.
//
// An instance's components.json:
//   { "components": [{ "id": "operating", "name": "Operating budget",
//                      "short": "Operating", "ledger": "expenditures" }, ...] }
// Without one, a year has a single component, "budget". Other keys:
// "accounts" (below), "url" (where the part has a site of its own), and
// "voteNote" (HTML shown in [[votes]] for a part voted on elsewhere, until a
// result is recorded for it).
//
// Amounts. A full version (a ledger stage) is an amount for its component
// (stage.component, else the component that names its ledger, else the
// first). When one ledger carries several parts (a town's report lists the
// school budget and the regional levy as accounts of its own), a component
// may claim accounts by pattern ("accounts": a regular expression); a full
// version then sets every claiming component and its own component, which
// takes the accounts no one claims. A total-only step may carry amounts by component
// ({ "components": { "operating": 3224680900, "capital": 33103700 } }) or
// one component's amount ({ "component": "capital", "total": ... }).
// Components a step does not mention carry forward from earlier steps, so
// a board setting one component's figure changes only that one. With one
// component nothing carries: a step's total is its own.
//
// Votes. A referendum event's timeline may carry results by component:
// [{ component, passed, yes?, no? }]; the latest result of each component
// is its status.

import { total } from './year.js'

export const DEFAULT = [{ id: 'budget', name: 'Budget', short: 'Budget' }]

export const componentList = (config) => {
  const list = config?.components ?? DEFAULT
  const ids = new Set()
  for (const c of list) {
    if (!c.id || !c.name) throw new Error('components.json: every component needs an id and a name')
    if (ids.has(c.id)) throw new Error(`components.json: two components have the id "${c.id}"`)
    ids.add(c.id)
  }
  return list
}

const own = (components, s, ledger) => s.component ?? components.find((c) => c.ledger && c.ledger === ledger)?.id ?? components[0].id

// A full version's amounts by component: each account to the component
// claiming it, the rest to the version's own.
export const splitVersion = (components, s, ledger) => {
  const claims = components.filter((c) => c.accounts).map((c) => [c.id, new RegExp(c.accounts)])
  const mine = own(components, s, ledger)
  if (!claims.length) return { [mine]: total(s.amounts) }
  const out = Object.fromEntries([[mine, 0], ...claims.map(([id]) => [id, 0])])
  for (const [a, v] of Object.entries(s.amounts)) {
    const id = claims.find(([, re]) => re.test(a))?.[0] ?? mine
    out[id] += v
  }
  return out
}

// The amount (cents) of each component as of step `s`: its own, and the
// others carried from the steps before it (by date; a step on the same
// date counts only if it comes first in `steps`).
export const amountsAt = (steps, components, s, ledger) => {
  const ordered = [...steps].sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))
  const out = {}
  for (const x of ordered) {
    if (x.history) continue
    if (x.amounts) Object.assign(out, splitVersion(components, x, ledger))
    else if (x.components) Object.assign(out, x.components)
    else if (x.total != null) out[own(components, x, ledger)] = x.total
    if (x === s) break
  }
  return out
}

// A step's total: with several components, the sum of all of them as of
// the step; with one, the step's own figure.
export const stepTotal = (steps, components, s, ledger) => {
  if (s.amounts && components.length === 1) return total(s.amounts)
  if (components.length === 1 || s.history) return s.amounts ? total(s.amounts) : s.total ?? total(s.components ?? {})
  return total(amountsAt(steps, components, s, ledger))
}

// The latest vote on each component: { id: { date, passed, yes, no } }.
// Results come from events' timelines (results: [...]) and hand-entered
// steps with results.
export const voteStatus = (y) => {
  const items = [...(y.townSteps ?? []), ...(y.events ?? []).filter((e) => e.timeline).map((e) => e.timeline)]
    .filter((t) => t.results).sort((a, b) => a.date.localeCompare(b.date))
  const out = {}
  for (const t of items) for (const r of t.results) out[r.component] = { date: t.date, ...r }
  return out
}
