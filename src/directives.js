// Directives: the one-line [[name args]] blocks a page uses to place tables,
// charts and lists, and the inline {{kind:stage}} figures. Pure functions.
//
// A directive is registered by name as (ctx, ...args) => html, and a flag
// (for [[when flag]] blocks) as (ctx) => boolean. The built-in ones are
// below; an instance adds its own or replaces these through its
// directives.mjs, which exports { directives, flags } of the same shapes.
//
// `ctx` (see context()) is the year as known on the view's date, with the
// helpers directives share: stages by id or role, totals, the variant's
// categories, links to sources.
//
// Stages are named by id or by role:
//   latest     the newest full version of this year's budget
//   baseline   the year the changes are measured from (also "base")
//   previous   the earlier adopted year shown beside it
//   request    a stage the headline figures also compare with (optional)
// A stage's `period` ("2025–26") is how it is named in running text; it
// defaults to its `short` label.

import { codeName, resolve } from './categories.js'
import { checksDirective, knownChecks } from './checks.js'
import { derivedDirective } from './derived.js'
import { amountsAt, DEFAULT, splitVersion, stepTotal, voteStatus } from './components.js'
import { hbars } from './charts.js'
import { dollars, esc, longDate, MINUS, percent, shortDate, signed, yearLabel } from './format.js'
import { changeCell, hashOf, num, pickTable, renderTable, table } from './tables.js'
import { diff, NOW, total } from './year.js'

// ---------- the shared context ----------

export const context = (y, { site = {}, snapshots = [], today, cats, variant = 'main', plugins = {}, downloads = [], components = DEFAULT } = {}) => {
  const stage = Object.fromEntries(y.stages.map((s) => [s.id, s]))
  const role = (r) => y.stages.find((s) => s.role === r)
  const base = y.stages.find((s) => s.baseline) ?? role('baseline')
  if (!base) throw new Error(`no baseline stage on ${y.at}`)
  // A baseline read from a spreadsheet has its parts from its accounts
  // (components.js); the same every time, so it is kept on the stage.
  if (!base.components && base.amounts && components.length > 1) base.components = splitVersion(components, base, y.ledger)
  const previous = role('previous') ?? y.stages.find((s) => s.history && !s.baseline)
  // This year's full versions (every account), in date order; `full` is the
  // newest. A version identical to the next one is not shown as a column.
  const fulls = y.stages.filter((s) => !s.history)
  const full = fulls.at(-1)
  const shownFulls = fulls.filter((s, i) => !(fulls[i + 1] && diff(s.amounts, fulls[i + 1].amounts).length === 0))
  const pick = (id) => (id === 'latest' ? full
    : id === 'base' || id === 'baseline' ? base
      : id === 'previous' ? previous
        : stage[id] ?? role(id))
  // Totals are sums of the lines; a total-only step carries its total. With
  // several components, a step's total is all of them as of that step
  // (components.js).
  const everyStep = [...y.stages, ...(y.summarySteps ?? [])]
  const totalOf = (s) => stepTotal(everyStep, components, s, y.ledger)
  const componentsAt = (s) => amountsAt(everyStep, components, s, y.ledger)
  const period = (s) => s.period ?? s.short
  const v = resolve(cats, variant, y.accounts, y.descriptions)
  const codeOf = (kind) => (acct) => v.codesOf[acct]?.[kind]
  // Accounts grouped by a code, in code order: [[code, accounts], ...].
  const byCodeOf = (kind, list) => {
    const out = {}
    for (const a of list) (out[codeOf(kind)(a)] ??= []).push(a)
    return Object.entries(out).sort(([p], [q]) => (p < q ? -1 : p > q ? 1 : 0))
  }
  // The baseline, then this year's full stages and total-only steps by date.
  const steps = () => [base, ...[...y.stages.filter((s) => !s.history), ...(y.summarySteps ?? [])].sort((a, b) => a.date.localeCompare(b.date))]
  // A source without a public link yet shows as plain text.
  const link = (x) => (x.url ? `<a href="${esc(x.url)}">${esc(x.title)}</a>` : `<span class="unlinked">${esc(x.title)}</span>`)
  // A source is a key into the year's sources, or a document cited by an event.
  const src = (x) => (x && typeof x === 'object' ? link(x) : x && y.sources[x] ? link(y.sources[x]) : '')
  // Documents cited by the event that produced a stage or step, then those
  // added on their own for it (a document event naming the stage).
  const docsFor = (s) => [
    ...((y.events ?? []).find((e) => e.version?.stage === s.id || e.step === s.id)?.answers.documents ?? []),
    ...(y.events ?? []).filter((e) => e.answers.stage === s.id && !e.version).flatMap((e) => e.answers.documents ?? []),
  ]
  const cites = (s) => (s.source ? src(s.source) : docsFor(s).map(link).join(' &middot; '))
  return {
    y, site, snapshots, cats, variant, plugins, v,
    // Files a directive asks for (table downloads), written with the view;
    // toRoot leads from the view's root to the variant's, where they live.
    downloads, toRoot: y.at === NOW ? '' : '../',
    today: y.at === NOW ? today ?? new Date().toISOString().slice(0, 10) : y.at,
    stage, base, previous, fulls, full, shownFulls, pick, totalOf, period, components, componentsAt,
    baseTotal: totalOf(base),
    codeOf, byCodeOf,
    chip: (c) => `<span class="code">${esc(c)}</span> `,
    nameOf: (kind, c) => codeName(cats, kind, c),
    sumOf: (s, list) => list.reduce((t, a) => t + (s.amounts[a] ?? 0), 0),
    typeWord: v.terms?.category ?? 'category',
    catWord: v.terms?.detail ?? 'detail',
    kindOf: (s) => (s.history ? 'k-prior' : 'k-year'),
    steps,
    latest: () => steps().at(-1),
    yr: yearLabel(y.year),
    link, src, docsFor, cites,
  }
}

const cap = (s) => s[0].toUpperCase() + s.slice(1)

// ---------- tables ----------

const keys = (c) => {
  const now = c.latest()
  if (now === c.base) return ''
  const t = c.totalOf(now)
  const request = c.y.stages.find((s) => s.role === 'request')
  return `<div class="keys">
  <div class="key"><span class="k-label">${esc(now.label)}</span><span class="k-value">${dollars(t)}</span></div>
  <div class="key"><span class="k-label">Change from ${esc(c.base.label)}</span><span class="k-value">${signed(t - c.baseTotal)}</span><span class="k-sub">${percent(c.baseTotal, t)}</span></div>
  ${request && request !== now && c.totalOf(request) !== t ? `<div class="key"><span class="k-label">Change from ${esc(request.keyLabel ?? request.label)}</span><span class="k-value">${signed(t - c.totalOf(request))}</span><span class="k-sub">${percent(c.totalOf(request), t)}</span></div>` : ''}
</div>`
}

const stages = (c) => table({
  caption: `The ${esc(c.yr)} budget at each step`,
  head: ['Step', 'Date', 'Total', `Change from ${esc(c.period(c.base))}`, '%'],
  rows: `<tbody>${c.steps().map((s) => {
    const t = c.totalOf(s)
    const cited = c.cites(s)
    return `<tr${s === c.latest() ? ' class="current"' : ''}><th scope="row">${esc(s.label)}${cited ? `<br><span class="src">${cited}</span>` : ''}</th><td class="num">${s.date ? longDate(s.date) : '&ndash;'}</td>${num(dollars(t), c.kindOf(s))}${s.history ? num('&ndash;') + num('&ndash;') : changeCell(t - c.baseTotal) + num(percent(c.baseTotal, t))}</tr>`
  }).join('')}</tbody>`,
  kinds: [null, null, null, 'k-change', 'k-change'],
})

const cols = (c) => [c.previous, c.base, ...c.shownFulls].filter(Boolean)
const colHead = (c) => cols(c).map((s) => esc(s.short))
const colKinds = (c) => [null, ...cols(c).map(c.kindOf), 'k-change']
const changeHead = (c) => `Change from ${esc(c.period(c.base))}`

const groups = (c) => {
  if (!c.full) return ''
  const cs = cols(c)
  const rows = c.v.categories.map((g) => {
    const sums = cs.map((s) => c.sumOf(s, g.accounts))
    return `<tr><th scope="row">${esc(g.name)}</th>${sums.map((m) => num(dollars(m))).join('')}${changeCell(sums.at(-1) - sums[1])}</tr>`
  }).join('')
  const tot = cs.map((s) => total(s.amounts))
  return table({
    caption: `Spending by ${c.typeWord}`,
    head: [cap(c.typeWord), ...colHead(c), changeHead(c)],
    rows: `<tbody>${rows}</tbody><tfoot><tr><th scope="row">Total of the lines</th>${tot.map((t) => num(dollars(t))).join('')}${changeCell(tot.at(-1) - tot[1])}</tr></tfoot>`,
    kinds: colKinds(c),
  })
}

const objects = (c) => {
  if (!c.full) return ''
  const cs = cols(c)
  // A category's rows: its accounts subtotaled by its detail code, or each
  // account when its detail is "lines".
  const rowsOf = (g) => (g.detail === 'lines'
    ? g.accounts.map((a) => [`<span class="code">${esc(a)}</span> ${esc(c.y.descriptions[a] ?? '')}`, [a]])
    : c.byCodeOf(g.detail, g.accounts).map(([code, list]) => [`${c.chip(code)}${esc(c.nameOf(g.detail, code))}`, list]))
  const body = c.v.categories.map((g) => {
    const mine = rowsOf(g)
    const sub = cs.map((s) => c.sumOf(s, g.accounts))
    return `<tbody><tr class="group"><th scope="rowgroup" colspan="${cs.length + 2}">${esc(g.name)}</th></tr>
${mine.map(([label, list]) => { const m = cs.map((s) => c.sumOf(s, list)); return `<tr><th scope="row">${label}</th>${m.map((x) => num(dollars(x))).join('')}${changeCell(m.at(-1) - m[1])}</tr>` }).join('\n')}
${mine.length > 1 ? `<tr class="subtotal"><th scope="row">${esc(g.name)}, total</th>${sub.map((x) => num(dollars(x))).join('')}${changeCell(sub.at(-1) - sub[1])}</tr>` : ''}</tbody>`
  }).join('\n')
  return table({ caption: `Spending by ${c.catWord}`, head: [cap(c.catWord), ...colHead(c), changeHead(c)], rows: body, cls: 'wide', kinds: colKinds(c) })
}

const changes = (c, from, to) => {
  const a = c.pick(from), b = c.pick(to)
  if (!a || !b || a === b) return ''
  const all = diff(a.amounts, b.amounts)
  if (!all.length) return '<p class="no-change">No accounts changed.</p>'
  // A relabeled group that nets to zero is a change of account numbers or
  // labels, not of money: leave it out of the table and say so.
  const notes = (c.y.relabeled ?? []).filter((r) => all.some((x) => r.accounts.includes(x.account)))
  const silent = new Set(notes.filter((r) => all.filter((x) => r.accounts.includes(x.account)).reduce((s, x) => s + x.change, 0) === 0).flatMap((r) => r.accounts))
  const d = all.filter((x) => !silent.has(x.account))
  const rows = d.map((x) => `<tr><th scope="row"><span class="code">${x.account}</span> ${esc(c.y.descriptions[x.account] ?? '')}</th>${num(dollars(x.from))}${num(dollars(x.to))}${changeCell(x.change)}</tr>`).join('')
  const net = d.reduce((s, x) => s + x.change, 0)
  return table({
    caption: `Accounts that changed: ${esc(a.short)} to ${esc(b.short)}`,
    head: ['Account', esc(a.short), esc(b.short), 'Change'],
    rows: `<tbody>${rows}</tbody><tfoot><tr><th scope="row">Net change</th><td></td><td></td>${changeCell(net)}</tr></tfoot>`,
    kinds: [null, c.kindOf(a), c.kindOf(b), 'k-change'],
  }) + notes.map((r) => `<p class="note">Not shown: ${esc(r.note)}</p>`).join('')
}

// [[lines]]: every account, in sections; [[lines A B]], only sections A
// and B (category ids, or codes when lines are grouped by a code).
const lines = (c, ...only) => {
  if (!c.full) return ''
  const cs = cols(c)
  // Sections: the variant's categories, or the accounts grouped by a code.
  const by = c.v.lineItems ?? 'category'
  const all = by === 'category'
    ? c.v.categories.map((g) => ({ id: g.id, head: esc(g.name), name: g.name, list: g.accounts }))
    : c.byCodeOf(by, c.y.accounts).map(([code, list]) => ({ id: code, head: `${c.chip(code)}${esc(c.nameOf(by, code))}`, name: c.nameOf(by, code), list }))
  for (const id of only) if (!all.some((x) => x.id === id)) throw new Error(`[[lines ${only.join(' ')}]]: no section ${id}`)
  const sections = only.length ? all.filter((x) => only.includes(x.id)) : all
  const body = sections.map(({ head, name, list }) => {
    const sub = cs.map((s) => c.sumOf(s, list))
    return `<tbody><tr class="group"><th scope="rowgroup" colspan="${cs.length + 2}">${head}</th></tr>
${list.map((acct) => `<tr><th scope="row"><span class="code">${acct}</span> ${esc(c.y.descriptions[acct] ?? '')}</th>${cs.map((s) => num(dollars(s.amounts[acct] ?? 0))).join('')}${changeCell((c.full.amounts[acct] ?? 0) - (c.base.amounts[acct] ?? 0))}</tr>`).join('\n')}
${list.length > 1 ? `<tr class="subtotal"><th scope="row">${esc(name)}, total</th>${sub.map((x) => num(dollars(x))).join('')}${changeCell(sub.at(-1) - sub[1])}</tr>` : ''}</tbody>`
  }).join('\n')
  // The total of the sections shown (all of them: every line).
  const tot = cs.map((s) => (only.length ? sections.reduce((n, x) => n + c.sumOf(s, x.list), 0) : total(s.amounts)))
  return table({
    caption: only.length ? `Every account: ${esc(sections.map((x) => x.name).join(', '))}` : 'Every account',
    head: ['Account', ...colHead(c), changeHead(c)],
    rows: `${body}<tfoot><tr><th scope="row">${only.length ? 'Total' : 'Total of the lines'}</th>${tot.map((t) => num(dollars(t))).join('')}${changeCell(tot.at(-1) - tot[1])}</tr></tfoot>`,
    cls: 'wide lines',
    kinds: colKinds(c),
  }) + (c.y.relabeled ?? []).map((r) => `<p class="note">${esc(r.note)}</p>`).join('')
}

// ---------- charts ----------

const stagechart = (c) => hbars({
  id: 'chart-steps',
  title: `Total at each step, compared with ${c.period(c.base)}`,
  note: `Same figures as the table below. Percentages are changes from ${c.period(c.base)}.`,
  legend: [['k-prior', c.base.label], ['k-year', `${c.yr} budget at each step`]],
  groups: c.steps().map((s) => {
    const t = c.totalOf(s)
    return { label: s.short, bars: [{ value: t, kind: c.kindOf(s), text: s.history ? dollars(t) : `${dollars(t)} (${percent(c.baseTotal, t)})` }] }
  }),
})

const groupchart = (c) => {
  if (!c.full) return ''
  const sums = (s) => Object.fromEntries(c.v.categories.map((g) => [g.id, c.sumOf(s, g.accounts)]))
  const a = sums(c.base), b = sums(c.full)
  const order = c.v.categories.map((g) => ({ ...g, label: g.name })).sort((g, h) => (b[h.id] ?? 0) - (b[g.id] ?? 0))
  const all = total(c.full.amounts)
  return hbars({
    id: 'chart-types',
    title: `Spending by ${c.typeWord}, ${c.period(c.base)} and ${c.yr}`,
    note: `Same figures as the table below. Percentages are shares of the ${c.yr} budget.`,
    legend: [['k-prior', c.base.label], ['k-year', `${c.yr}: ${c.full.short}`]],
    groups: order.map((g) => ({
      label: g.label,
      bars: [
        { value: a[g.id] ?? 0, kind: 'k-prior', text: dollars(a[g.id] ?? 0), tipLabel: `${g.label}, ${c.base.short}` },
        { value: b[g.id] ?? 0, kind: 'k-year', text: `${dollars(b[g.id] ?? 0)} (${Math.round(((b[g.id] ?? 0) / all) * 100)}%)`, tipLabel: `${g.label}, ${c.full.short}` },
      ],
    })),
  })
}

// Reductions between two stages, largest first. Reductions smaller than
// `small` dollars (default 1,000) are combined into one bar.
const cutchart = (c, from, to, small = '1000') => {
  if (!c.pick(from) || !c.pick(to)) return ''
  const limit = Number(small) * 100
  const d = diff(c.pick(from).amounts, c.pick(to).amounts).filter((x) => x.change < 0)
  const relabeled = new Set((c.y.relabeled ?? []).flatMap((r) => r.accounts))
  const little = d.filter((x) => !relabeled.has(x.account) && -x.change < limit)
  const big = d.filter((x) => !relabeled.has(x.account) && -x.change >= limit)
  const rows = big.map((x) => ({ label: c.y.descriptions[x.account] ?? x.account, value: -x.change }))
  if (little.length) rows.push({ label: `${little.length} smaller lines`, value: -little.reduce((s, x) => s + x.change, 0), detail: little.map((x) => c.y.descriptions[x.account]).join(', ') })
  rows.sort((p, q) => q.value - p.value)
  return hbars({
    id: 'chart-cuts',
    title: 'Reductions to reach the final budget, largest first',
    note: `Same figures as the table below.${little.length ? ` The smaller lines are ${esc(rows.find((r) => r.detail).detail)}.` : ''}`,
    labelWidth: 250,
    groups: rows.map((r) => ({ label: r.label, bars: [{ value: r.value, kind: 'k-change', text: `${MINUS}${dollars(r.value)}` }] })),
  })
}

// ---------- steps, sources and what happens next ----------

// A link to a section of the governing document (a charter), when the site
// names one: site.charter = { base, short }.
const charterLink = (c, sec) => `<a href="${c.site.charter.base}${sec}">${esc(c.site.charter.short ?? 'Charter')} &sect;${sec.replace(/^Section/, '')}</a>`
const voteText = (v) => `Yes ${v.yes.toLocaleString('en-US')}, no ${v.no.toLocaleString('en-US')}`
// site.text.advisory: the sentence for a non-binding question's results,
// with {high}, {low} and {right}.
const advisoryText = (c, a) => (c.site.text?.advisory ?? 'Non-binding question: too high {high}, too low {low}, just right {right}.')
  .replace(/\{(high|low|right)\}/g, (_, k) => a[k])

// Hand-entered steps and the timeline entries of recorded events (an
// event's sources are the people who recorded it, not shown).
export const timelineItems = (y) => [...(y.townSteps ?? []), ...(y.events ?? []).filter((e) => e.timeline).map((e) => ({ ...e.timeline, sources: e.answers.documents ?? [] }))]
  .sort((a, b) => a.date.localeCompare(b.date))

// Results by component, with counts: "Operating budget: Yes 1,767, no 1,048."
const resultsText = (c, t) => (t.vote ? '' : (t.results ?? []).filter((r) => r.yes != null)
  .map((r) => ` <strong class="vote">${esc(c.components.find((x) => x.id === r.component)?.name ?? r.component)}: ${voteText(r)}.</strong>`).join(''))
const townsteps = (c) => `<ol class="timeline">${timelineItems(c.y).map((t) => `<li>
  <span class="t-date">${esc(t.dateLabel ?? shortDate(t.date))}</span>
  <div class="t-body"><p>${esc(t.text)}${t.vote ? ` <strong class="vote">${esc(t.voteLabel ?? c.site.text?.voteLabel ?? 'Budget')}: ${voteText(t.vote)}.</strong>` : ''}${resultsText(c, t)}</p>
  ${t.advisory ? `<p class="t-aside">${advisoryText(c, t.advisory)}</p>` : ''}
  ${t.charter || t.sources?.length ? `<p class="t-src">${[t.charter ? charterLink(c, t.charter) : '', ...(t.sources ?? []).map(c.src)].filter(Boolean).join(' &middot; ')}</p>` : ''}</div>
</li>`).join('\n')}</ol>`

// [[sources group]]: sources by the site they are on. site.documents =
// { groups: { school: "andoverelementaryct.org", ... }, exclude: [domain] };
// a source on none of the groups' sites is in "other". Without a group,
// every source.
export const sourceList = (c, which) => {
  const groups = c.site.documents?.groups ?? {}
  const exclude = c.site.documents?.exclude ?? []
  // The year's sources, then documents cited by events, each listed once.
  const all = [...Object.values(c.y.sources ?? {}), ...(c.y.events ?? []).flatMap((e) => e.answers.documents ?? [])]
  const seen = new Set()
  const unique = all.filter((x) => !x.url || (!seen.has(x.url) && seen.add(x.url)))
  const group = (x) => Object.keys(groups).find((k) => (x.url ?? '').includes(groups[k])) ?? 'other'
  return unique.filter((x) => !exclude.some((d) => (x.url ?? '').includes(d)) && (!which || group(x) === which))
}
const sources = (c, which) => {
  const list = sourceList(c, which)
  if (!list.length) return '<p class="meta">None yet.</p>'
  return `<ul class="sources">${list.map((x) => `<li>${c.link(x)}</li>`).join('')}</ul>`
}

// [[upcoming]]: "What happens next", from announcement events, as of the
// view date. It needs the instance's event types (plugins.types) and, for
// announcements from the year's calendar, plugins.planYear. An
// announcement is dropped when:
//  - a later one names the same meeting: same kind and date, or the
//    earlier one was only a deadline or "not yet scheduled";
//  - the meeting has happened: the step it names (its type's `happens`) is
//    recorded after the announcement;
//  - its date has passed.
const announcementType = (c) => Object.values(c.plugins.types ?? {}).find((t) => t.kind === 'announcement')
export const upcomingItems = (c) => {
  const events = c.y.events ?? []
  const at = announcementType(c)
  const ann = at ? events.filter((e) => e.type === at.id) : []
  if (!ann.length) return []
  const happened = (a, s) => s.answers.date > a.date && at.happens(a, s)
  // An announcement from the year's calendar (e.plan) names its item: a
  // later announcement of the same item replaces it, and the item's own
  // step (its type, kind and turn) ends it.
  const plan = Object.fromEntries((c.y.year && c.plugins.planYear ? c.plugins.planYear(c.y.year) : []).map((it) => [it.key, it]))
  const steps = events.filter((e) => e.timeline)
  const planDone = (e) => {
    const r = plan[e.plan].record
    const mine = steps.filter((s) => s.type === r.type && (!r.kind || s.answers.kind === r.kind))
      .sort((a, b) => a.answers.date.localeCompare(b.answers.date))
    const s = mine[(r.nth ?? 1) - 1]
    return !!s && s.answers.date >= e.answers.date
  }
  const same = (e, f) => (e.plan && f.plan ? e.plan === f.plan
    : e.answers.what === f.answers.what && (e.answers.what !== 'other' || e.answers.description.trim().toLowerCase() === f.answers.description.trim().toLowerCase()) &&
      (e.answers.timing !== 'on' || f.answers.when === e.answers.when))
  const replaced = (e, i) => ann.slice(i + 1).some((f) => same(e, f))
  return ann.filter((e, i) => !replaced(e, i))
    .filter((e) => !(e.plan && plan[e.plan] ? planDone(e) : steps.some((s) => happened(e.answers, s))))
    .filter((e) => e.answers.timing === 'later' || e.answers.when >= c.today)
    .sort((p, q) => (p.answers.when ?? '9999').localeCompare(q.answers.when ?? '9999'))
}
const upcoming = (c) => {
  const items = upcomingItems(c)
  if (!items.length) return ''
  const at = announcementType(c)
  return `<ul class="upcoming">${items.map((e) => {
    const { head, text } = at.listing(e.answers)
    const docs = (e.answers.documents ?? []).map(c.link).join(' &middot; ')
    return `<li><strong>${esc(head)}</strong> ${esc(text)}${docs ? ` <span class="src">(${docs})</span>` : ''}</li>`
  }).join('\n')}</ul>`
}

// [[versions]]: each full version after the first, with the explanation
// recorded with it and the accounts that changed.
const versions = (c) => {
  const explanation = (s) => (c.y.events ?? []).find((e) => e.version?.stage === s.id)?.answers.explanation?.trim()
  return c.fulls.slice(1).map((s, i) => {
    const prev = c.fulls[i]
    const text = explanation(s)
    const paras = text ? text.split(/\n\s*\n/).map((para) => `<p>${esc(para)}</p>`).join('\n') : ''
    return `<h2>${esc(prev.short)} to ${esc(s.short)}</h2>\n${paras}\n${changes(c, prev.id, s.id)}`
  }).join('\n') || '<p>There is only one version of the budget so far.</p>'
}

// [[snapshots]]: links to the site as it stood on earlier dates (current
// view only; a snapshot does not list the others).
const snapshots = (c) => (c.y.at === NOW ? `<ul class="snapshots" id="snapshots">${c.snapshots.map((s) => `<li><a href="${s.at}/index.html">${esc(longDate(s.at))}: ${esc(s.title)}</a><br><span class="s-text">${esc(s.text)}</span></li>`).join('')}</ul>` : '')

// ---------- transcribed tables ----------

// [[table set#id title="..." caption="..." cols=a,b rows=3-8 notes=false]]:
// a table from data/tables/<set>.json, as known on the view's date, with
// downloads of the whole table (Excel and CSV) and of every table of the
// set as known on this date (downloads/<set>.xlsx in the view's folder, so
// a page may link to it by that name). A table not yet public stops the
// build. site.tables.sets.<set>.title names a set in its download link.
const tableDirective = (c, ref = '', opts = {}) => {
  const [set, id] = ref.split('#')
  const all = c.y.tables?.[set]
  if (!all) throw new Error(`[[table ${ref}]]: no table set "${set}"`)
  const t = all.find((x) => x.id === id)
  if (!t) throw new Error(`table ${set}#${id} is not known on ${c.y.at}`)
  const base = `downloads/tables/${set}--${id}--${hashOf(t)}`
  const setTitle = c.site.tables?.sets?.[set]?.title ?? set
  c.downloads.push({ csv: `${base}.csv`, xlsx: `${base}.xlsx`, tables: [t], title: t.title })
  const links = `<span class="t-downloads">Download: <a href="${c.toRoot}${base}.xlsx">Excel</a> &middot; <a href="${c.toRoot}${base}.csv">CSV</a> &middot; <a href="downloads/${set}.xlsx">${esc(setTitle)}, every table (Excel)</a></span>`
  return renderTable(pickTable(t, opts), { title: opts.title, caption: opts.caption, notes: opts.notes !== 'false' }, links)
}

// ---------- components ----------

// [[components STAGE]]: each component's amount at a stage (default the
// latest step), beside the baseline's when it has them (base.components).
// A component's name, linked to its own site when it has one.
const partName = (k) => (k.url ? `<a href="${esc(k.url)}">${esc(k.name)}</a>` : esc(k.name))

const componentsTable = (c, id = 'latest') => {
  const s = id === 'latest' ? c.latest() : c.pick(id) ?? (c.y.summarySteps ?? []).find((x) => x.id === id)
  if (!s) throw new Error(`stage ${id} is not known on ${c.y.at}`)
  const now = c.componentsAt(s)
  const was = c.base.components ?? null
  const rows = c.components.map((k) => `<tr><th scope="row">${partName(k)}</th>${was ? num(dollars(was[k.id] ?? 0)) : ''}${num(now[k.id] == null ? '&ndash;' : dollars(now[k.id]))}${was ? changeCell((now[k.id] ?? 0) - (was[k.id] ?? 0)) : ''}</tr>`).join('')
  const sum = (m) => Object.values(m).reduce((a, b) => a + b, 0)
  return table({
    caption: `The ${esc(c.yr)} budget by part: ${esc(s.short ?? s.label)}`,
    head: ['Part', ...(was ? [esc(c.base.short)] : []), esc(s.short ?? s.label), ...(was ? ['Change'] : [])],
    rows: `<tbody>${rows}</tbody><tfoot><tr><th scope="row">Total</th>${was ? num(dollars(sum(was))) : ''}${num(dollars(sum(now)))}${was ? changeCell(sum(now) - sum(was)) : ''}</tr></tfoot>`,
    kinds: [null, ...(was ? ['k-prior'] : []), c.kindOf(s), ...(was ? ['k-change'] : [])],
  })
}

// Where a component's vote stands: "passed on June 16, 2026".
export const statusText = (c, id) => {
  if (!c.components.some((k) => k.id === id)) throw new Error(`no component ${id}`)
  const v = voteStatus(c.y)[id]
  return !v ? 'not yet voted on' : `${v.passed ? 'passed' : 'failed'} on ${longDate(v.date)}`
}

// [[votes]]: each component's latest vote. A component voted on somewhere
// else (a regional district's budget, voted on across its member towns)
// gives its voteNote instead.
const votes = (c) => {
  const st = voteStatus(c.y)
  return table({
    caption: 'Where each part of the budget stands',
    head: ['Part', 'Latest vote', 'Result', 'Yes', 'No'],
    rows: `<tbody>${c.components.map((k) => {
      const v = st[k.id]
      if (!v && k.voteNote) return `<tr><th scope="row">${partName(k)}</th><td colspan="4">${k.voteNote}</td></tr>`
      return `<tr><th scope="row">${partName(k)}</th>${v ? `<td class="num">${longDate(v.date)}</td><td class="num">${v.passed ? 'Passed' : 'Failed'}</td>${num(v.yes?.toLocaleString('en-US') ?? '&ndash;')}${num(v.no?.toLocaleString('en-US') ?? '&ndash;')}` : `<td class="num">&ndash;</td><td class="num">Not yet voted on</td>${num('&ndash;')}${num('&ndash;')}`}</tr>`
    }).join('')}</tbody>`,
  })
}

// ---------- inline figures ----------

// {{total:STAGE}}, {{change:STAGE}}, {{pct:STAGE}}, {{compare:STAGE}}.
// "latest" here is the newest step of any kind, total-only steps included.
// A stage may name a component: {{total:latest@capital}} is the capital
// amount as of the latest step, compared with the baseline's capital.
export const figure = (c, kind, ref) => {
  const [id, part] = ref.split('@')
  if (part) {
    if (!c.components.some((k) => k.id === part)) throw new Error(`no component ${part}`)
    const st = id === 'latest' ? c.latest() : id === 'base' || id === 'baseline' ? c.base : c.stage[id] ?? (c.y.summarySteps ?? []).find((x) => x.id === id) ?? c.pick(id)
    if (!st) throw new Error(`stage ${id} is not known on ${c.y.at}`)
    const t = (st === c.base ? c.base.components ?? {} : c.componentsAt(st))[part]
    if (t == null) throw new Error(`stage ${id} has no amount for ${part} on ${c.y.at}`)
    const b = c.base.components?.[part]
    if (kind === 'total') return dollars(t)
    if (b == null) throw new Error(`the baseline has no amount for ${part}`)
    const pct = percent(b, t).replace(/^[+−]/, '')
    if (kind === 'compare') return t === b ? 'the same as' : `${pct} ${t > b ? 'more' : 'less'} than`
    return kind === 'change' ? dollars(Math.abs(t - b)) : pct
  }
  const s = id === 'latest' ? c.latest()
    : id === 'base' || id === 'baseline' ? c.base
      : c.stage[id] ?? (c.y.summarySteps ?? []).find((x) => x.id === id) ?? c.pick(id)
  if (!s) throw new Error(`stage ${id} is not known on ${c.y.at}`)
  const t = c.totalOf(s)
  const pct = percent(c.baseTotal, t).replace(/^[+−]/, '')
  if (kind === 'compare') return t === c.baseTotal ? 'the same as' : `${pct} ${t > c.baseTotal ? 'more' : 'less'} than`
  return kind === 'total' ? dollars(t) : kind === 'change' ? dollars(Math.abs(t - c.baseTotal)) : pct
}

// ---------- the registries ----------

export const DIRECTIVES = { keys, stages, groups, objects, changes, lines, sources, stagechart, groupchart, cutchart, townsteps, upcoming, versions, snapshots, table: tableDirective, components: componentsTable, votes, derived: derivedDirective, checks: checksDirective }

export const FLAGS = {
  // Any step past the baseline: a full version, or a total only.
  'has-budget': (c) => c.latest() !== c.base,
  'has-upcoming': (c) => upcomingItems(c).length > 0,
  'has-other-sources': (c) => sourceList(c, 'other').length > 0,
  'has-snapshots': (c) => c.y.at === NOW && c.snapshots.length > 0,
  'has-checks': (c) => knownChecks(c.y).length > 0,
}

// Text substitutions in page bodies: {{year}} and {{baseyear}}.
export const VARS = {
  year: (c) => c.yr,
  baseyear: (c) => yearLabel(c.period(c.base)),
}
