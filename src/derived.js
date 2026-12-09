// Derived figures: small pure computations from a year's figures, named in
// an instance's derived.json. Each declares its inputs, so the build can say
// which one is missing. Pure functions.
//
//   {
//     "levy": { "use": "apportion", "inputs": {
//       "amounts": { "operating": "total:latest@operating", "capital": "total:latest@capital" },
//       "enrollment": "table:levy#levy-2026-27/*/enrollment",
//       "credits": "table:levy#credit-offset/*/total" },
//       "decimals": 2 },
//     "millRate": { "use": "millRate", "inputs": {
//       "expenditures": "total:latest", "revenue": "fact:nonTaxRevenue",
//       "fundBalance": "fact:fundBalanceUsed", "grandList": "fact:grandList",
//       "collection": 0.985 } }
//   }
//
// An input is a number, an object of inputs, or a reference:
//   total:STAGE             a stage's total, in dollars
//   total:STAGE@COMPONENT   one component's amount at a stage
//   fact:NAME               a fact in year.json ("facts": { NAME: number or
//                           { "value", "date", "source" } }); a dated fact
//                           counts from that morning on. A fact that
//                           changed over the year is a list of dated
//                           values; the latest known that morning counts
//   table:SET#ID/ROW/COLUMN a table cell, the row by its label
//   table:SET#ID/*/COLUMN   a column, as { label: value } over item rows
// The computations (the "use"): apportion, millRate; an instance adds its
// own in lib/derived.mjs (export const kinds = { name: { compute, ... } }).

import { dollars, esc, percent } from './format.js'
import { table, num } from './tables.js'

// ---------- the computations ----------

const round = (n, d = 0) => Math.round(n * 10 ** d) / 10 ** d

// Shares of a total by count (enrollment), as rounded percents; amounts
// apportioned by them, rounded to the dollar; credits (by member) taken off
// the gross. RHAM's levy sheets work this way: 129 of 1,020 students is
// 12.65%, and Andover's operating levy is 12.65% of the operating budget.
export const apportion = ({ amounts, enrollment, credits = {} }, { decimals = 2 } = {}) => {
  const members = Object.keys(enrollment)
  const count = members.reduce((s, m) => s + enrollment[m], 0)
  if (!count) throw new Error('apportion: no enrollment')
  const rows = members.map((m) => {
    const share = round((enrollment[m] / count) * 100, decimals)
    const levies = Object.fromEntries(Object.entries(amounts).map(([k, v]) => [k, round((v * share) / 100)]))
    const gross = Object.values(levies).reduce((a, b) => a + b, 0)
    const credit = round(credits[m] ?? 0)
    return { member: m, enrollment: enrollment[m], share, levies, gross, credit, net: gross - credit }
  })
  const sum = (f) => rows.reduce((s, r) => s + f(r), 0)
  return {
    rows,
    total: {
      enrollment: count, share: round(sum((r) => r.share), decimals),
      levies: Object.fromEntries(Object.keys(amounts).map((k) => [k, sum((r) => r.levies[k])])),
      gross: sum((r) => r.gross), credit: sum((r) => r.credit), net: sum((r) => r.net),
    },
    // Rounded shares need not add to 100, nor rounded levies to the amount.
    checks: [
      ...(round(sum((r) => r.share), decimals) !== 100 ? [`The rounded shares add to ${round(sum((r) => r.share), decimals)}%, not 100%.`] : []),
      ...Object.entries(amounts).filter(([k, v]) => sum((r) => r.levies[k]) !== round(v)).map(([k, v]) => `The ${k} levies add to ${dollars(sum((r) => r.levies[k]) * 100)}, not ${dollars(round(v) * 100)}.`),
    ],
  }
}

// The mill rate: the levy to be raised (expenditures less other revenue and
// fund balance used, plus any abatements, less any other offsets: a credit
// owed the town, say), over the net taxable grand list
// times the collection rate, per $1,000. With a motor vehicle cap (a mill
// rate cap for motor vehicles, and the vehicles' share of the grand list),
// vehicles pay at most the cap and the rest of the grand list makes up the
// difference. Mill rates are rounded to `decimals` (2).
export const millRate = ({ expenditures, revenue = 0, fundBalance = 0, abatements = 0, offsets = 0, grandList, collection = 1, motorVehicles = null }, { decimals = 2 } = {}) => {
  if (!grandList) throw new Error('millRate: no grand list')
  const levy = expenditures - revenue - fundBalance + abatements - offsets
  const base = grandList * collection
  const plain = (levy / base) * 1000
  if (!motorVehicles || plain <= motorVehicles.cap) return { levy, mill: round(plain, decimals), exact: plain, capped: false }
  const mv = motorVehicles.grandList * collection
  const exact = ((levy - (mv * motorVehicles.cap) / 1000) / (base - mv)) * 1000
  return { levy, mill: round(exact, decimals), exact, capped: true, cap: motorVehicles.cap, uncapped: round(plain, decimals) }
}

// The tax on an assessment at a mill rate, in dollars.
export const taxOn = (assessment, mill) => round((assessment * mill) / 1000, 2)

// ---------- rendering ----------

// [[derived NAME]] for an apportionment: the members' levies.
const apportionTable = (r, spec, c) => {
  const parts = Object.keys(r.total.levies)
  const name = (k) => c.components.find((x) => x.id === k)?.name ?? spec.labels?.[k] ?? k
  const row = (label, x, cls = '') => `<tr${cls}><th scope="row">${esc(label)}</th>${num(x.enrollment.toLocaleString('en-US'))}${num(`${x.share.toFixed(2)}%`)}${parts.map((k) => num(dollars(x.levies[k] * 100))).join('')}${num(dollars(x.gross * 100))}${num(x.credit ? dollars(-x.credit * 100) : '&ndash;')}${num(dollars(x.net * 100))}</tr>`
  return table({
    caption: esc(spec.title ?? 'Levy by member'),
    head: [esc(spec.memberWord ?? 'Member'), esc(spec.countWord ?? 'Enrollment'), 'Share', ...parts.map((k) => esc(name(k))), 'Gross levy', 'Credit', 'Net levy'],
    rows: `<tbody>${r.rows.map((x) => row(x.member, x)).join('')}</tbody><tfoot>${row('Total', r.total)}</tfoot>`,
    kinds: [null, null, null, ...parts.map(() => 'k-year'), 'k-year', 'k-change', 'k-year'],
  }) + r.checks.map((t) => `<p class="note">${esc(t)}</p>`).join('')
}

// [[derived NAME]] for a mill rate: the worksheet, and the tax on the
// example assessments (spec.examples, in dollars).
const millTable = (r, spec, c, inputs) => {
  const line = (label, v) => `<tr><th scope="row">${esc(label)}</th>${num(v)}</tr>`
  const rows = [
    line('Expenditures', dollars(inputs.expenditures * 100)),
    inputs.revenue ? line('Less revenue other than taxes', dollars(-inputs.revenue * 100)) : '',
    inputs.fundBalance ? line('Less fund balance used', dollars(-inputs.fundBalance * 100)) : '',
    inputs.abatements ? line('Plus abatements', dollars(inputs.abatements * 100)) : '',
    inputs.offsets ? line(`Less ${spec.offsetLabel ?? 'other offsets'}`, dollars(-inputs.offsets * 100)) : '',
    line('To be raised by taxes', dollars(r.levy * 100)),
    line('Net taxable grand list', dollars(inputs.grandList * 100)),
    inputs.collection != null && inputs.collection !== 1 ? line('Collection rate', `${(inputs.collection * 100).toFixed(1)}%`) : '',
    r.capped ? line(`Motor vehicles, at the cap of ${r.cap} mills`, dollars(inputs.motorVehicles.grandList * 100)) : '',
    `<tr class="subtotal"><th scope="row">Mill rate</th>${num(r.mill.toFixed(2))}</tr>`,
  ].join('')
  const examples = (spec.examples ?? []).map((a) => `<tr><th scope="row">Assessment of ${dollars(a * 100)}</th>${num(dollars(taxOn(a, r.mill) * 100))}</tr>`).join('')
  return table({ caption: esc(spec.title ?? 'The mill rate'), head: ['Line', 'Amount'], rows: `<tbody>${rows}</tbody>` }) +
    (examples ? table({ caption: 'What it means for a tax bill', head: ['Assessment', 'Tax for the year'], rows: `<tbody>${examples}</tbody>` }) : '')
}

export const KINDS = {
  apportion: { compute: (i, s) => apportion(i, s), render: apportionTable, value: (r) => r.total.net },
  millRate: { compute: (i, s) => millRate(i, s), render: millTable, value: (r) => r.mill, format: (v) => v.toFixed(2) },
}

// ---------- inputs ----------

// A fact's value as known on the view's date (y.at): from year.json's
// facts and from published events that set it (a figure event's timeline
// carries { fact: { name, value } }), the latest dated before that morning.
export const factValue = (y, name, missing = (why) => new Error(`fact:${name} ${why} on ${y.at}`)) => {
  const f = y.facts?.[name]
  const fromEvents = (y.events ?? []).filter((e) => e.timeline?.fact?.name === name).map((e) => ({ value: e.timeline.fact.value, date: e.timeline.date }))
  if (f == null && !fromEvents.length) throw missing('is not a fact of the year')
  const known = [...(f == null ? [] : Array.isArray(f) ? f : [f]).map((x) => (typeof x === 'object' ? x : { value: x })), ...fromEvents]
    .filter((x) => !x.date || x.date < y.at).sort((a, b) => (a.date ?? '').localeCompare(b.date ?? ''))
  if (!known.length) throw missing('is not known yet')
  return known.at(-1).value
}

// The value of an input reference in a view's context; a missing one is
// an error naming it.
export const resolveInput = (c, ref, where) => {
  if (typeof ref === 'number' || ref === null) return ref
  if (typeof ref === 'object') return Object.fromEntries(Object.entries(ref).map(([k, v]) => [k, resolveInput(c, v, `${where}.${k}`)]))
  const missing = (why) => new Error(`derived ${where}: ${ref} ${why} on ${c.y.at}`)
  const [kind, rest] = [ref.slice(0, ref.indexOf(':')), ref.slice(ref.indexOf(':') + 1)]
  if (kind === 'total') {
    const [id, part] = rest.split('@')
    const s = id === 'latest' ? c.latest() : id === 'base' || id === 'baseline' ? c.base : c.stage[id] ?? (c.y.summarySteps ?? []).find((x) => x.id === id) ?? c.pick(id)
    if (!s) throw missing('is not known')
    const cents = part ? (s === c.base ? c.base.components ?? {} : c.componentsAt(s))[part] : c.totalOf(s)
    if (cents == null) throw missing('has no amount')
    return cents / 100
  }
  if (kind === 'fact') {
    return factValue(c.y, rest, missing)
  }
  if (kind === 'table') {
    const [path, row, col] = rest.split('/')
    const [set, id] = path.split('#')
    const t = c.y.tables?.[set]?.find((x) => x.id === id)
    if (!t) throw missing('is not known')
    const label = t.columns[0].key
    if (row === '*') return Object.fromEntries(t.rows.filter((r) => (r.type ?? 'item') === 'item' && r[label] != null).map((r) => [r[label], r[col]]))
    const r = t.rows.find((x) => x[label] === row)
    if (!r || r[col] == null) throw missing('has no such cell')
    return r[col]
  }
  throw new Error(`derived ${where}: unknown input ${ref}`)
}

// A derived figure computed in a view's context: { spec, inputs, result }.
export const derive = (c, name) => {
  const spec = c.plugins.derived?.[name]
  if (!spec) throw new Error(`no derived figure ${name}`)
  const kind = { ...KINDS, ...(c.plugins.derivedKinds ?? {}) }[spec.use]
  if (!kind) throw new Error(`derived ${name}: unknown kind ${spec.use}`)
  const inputs = resolveInput(c, spec.inputs, name)
  return { spec, kind, inputs, result: kind.compute(inputs, spec) }
}

// [[derived NAME]]
export const derivedDirective = (c, name) => {
  const { spec, kind, inputs, result } = derive(c, name)
  if (!kind.render) throw new Error(`derived ${name} has no table; use {{derived:${name}}}`)
  return kind.render(result, spec, c, inputs)
}

// {{derived:NAME}} and {{derived:NAME.FIELD}} in text.
export const derivedText = (c, ref) => {
  const [name, ...path] = ref.split('.')
  const { kind, result } = derive(c, name)
  const v = path.length ? path.reduce((o, k) => o?.[k], result) : kind.value(result)
  if (v == null) throw new Error(`derived ${ref}: no such value`)
  if (typeof v !== 'number') return String(v)
  if (!path.length) return kind.format ? kind.format(v) : dollars(v * 100)
  // Money fields as dollars; shares as percents; the rest as numbers.
  const key = path.at(-1)
  return /levy|levies|gross|credit|net|expenditures|revenue|balance|abatements|amount/i.test(path.join('.')) ? dollars(v * 100)
    : key === 'share' ? `${v.toFixed(2)}%` : key === 'mill' || key === 'uncapped' ? v.toFixed(2) : v.toLocaleString('en-US')
}

export { percent }
