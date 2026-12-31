// The event-type library. An event is something that happened or is coming
// (a vote, a meeting, a new version of the budget, an announcement), entered
// in the console or by a replay. Each type is data: its questions (rendered
// as a form), its checks, the banner it may post at once, the timeline entry
// it adds to the next approved update, and, for announcements, its line in
// "What happens next". Pure functions.
//
// The library has five kinds of type:
//   version        a full version of a ledger, from a spreadsheet
//   amount         a body sets a total (a total-only step)
//   amounts        a body sets every part's amount at once (a step with
//                  amounts by component)
//   referendum     a vote's result
//   meeting        a hearing or town meeting: a step, no new figures
//   announcement   a meeting or vote that is coming
//   table          a transcribed table (tables.js), from a file
//   figure         a body sets a figure that is not an amount (the mill
//                  rate): a dated value of a fact (derived.js)
//   document       documents added to the year's list on their own (a
//                  link, or a file uploaded to the year), optionally tied
//                  to a stage
// An instance's events.json picks types, names each one (its id is what
// events are stored under), and gives all the wording: bodies, options,
// banners and timeline text, as templates with {name} values. Banner and
// timeline text come only from these templates, so nothing advocacy-shaped
// can be posted unreviewed.
//
//   {
//     "format": 1,
//     "documents": "Documents to cite (...)",
//     "types": {
//       "referendum": { "use": "referendum", "label": "...", ... },
//       ...
//     }
//   }
//
// See types() below for what each kind reads from its entry.

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
export const monthDay = (iso) => {
  const [, m, d] = iso.split('-').map(Number)
  return `${MONTHS[m - 1]} ${d}`
}
// Associated Press style month abbreviations.
const SHORT_MONTHS = ['Jan.', 'Feb.', 'March', 'April', 'May', 'June', 'July', 'Aug.', 'Sept.', 'Oct.', 'Nov.', 'Dec.']
export const apDate = (iso) => { const [, m, d] = iso.split('-').map(Number); return `${SHORT_MONTHS[m - 1]} ${d}` }
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']
const weekday = (iso) => `${WEEKDAYS[new Date(`${iso}T12:00:00Z`).getUTCDay()]}, ${monthDay(iso)}`

export const blank = (v) => v === undefined || v === null || String(v).trim() === ''
const count = (n) => Number(n).toLocaleString('en-US')
export const money = (n) => `$${Math.round(Number(n)).toLocaleString('en-US')}`

// "{name}" values from vars; a missing one is an error in the wording.
export const say = (template, vars = {}) => String(template).replace(/\{(\w+)\}/g, (_, k) => {
  if (vars[k] === undefined || vars[k] === null) throw new Error(`wording "${template}": no value for {${k}}`)
  return vars[k]
})

// A links answer: an array of { title, url }; empty rows are ignored. A url
// is a web address, or a file uploaded to the year ("files/x.pdf").
export const linkList = (v) => (Array.isArray(v) ? v : []).filter((d) => !blank(d?.title) || !blank(d?.url))
const linkProblems = (v) => linkList(v).flatMap((d, i) => [
  ...(blank(d.title) ? [`Document ${i + 1}: give it a title.`] : []),
  ...(!/^https?:\/\/\S+$/.test(String(d.url ?? '').trim()) && !UPLOADED.test(String(d.url ?? '').trim()) ? [`Document ${i + 1}: the link must be a web address starting with http:// or https://.`] : []),
])

export const UPLOADED = /^files\/[\w.-]+$/

const options = (map) => Object.entries(map).filter(([, v]) => v.option).map(([k, v]) => [k, v.option])
const label = (w, id, fallback) => w.questions?.[id] ?? fallback

// ---------- the kinds of type ----------

// referendum: { label, questions, ballots: { id: { option, phrase,
// voteLabel } }, advisory (ask the non-binding counts), banner: { passed,
// failed }, timeline: { passed, failed } }. Values: {date} {ballot}
// {tally} (", 331 to 451" or empty).
// With parts: { parts: { id: { option (the question's name), phrase,
// component } }, banner: { parts }, timeline: { parts } }: several
// questions on one ballot, each with its own result. A part's answers are
// passed_<id> (yes, no, or "none": not on this ballot), yes_<id> and
// no_<id>. Templates have {date} and {results}: each part's phrase and
// result, with its tally in the banner ("the operating budget failed,
// 1,258 to 2,523, and the capital budget passed"). The timeline carries
// results by component (components.js).
const byParts = (w, docs) => {
  const ids = Object.keys(w.parts)
  const on = (a) => ids.filter((p) => a[`passed_${p}`] === 'yes' || a[`passed_${p}`] === 'no')
  // "a and b", but "a, 1 to 2, and b" once the items have commas of their own.
  const list = (items) => (items.length === 2 && !items[0].includes(',') ? items.join(' and ')
    : items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')}, and ${items.at(-1)}`)
  const results = (a, tally) => list(on(a).map((p) => `${w.parts[p].phrase} ${a[`passed_${p}`] === 'yes' ? 'passed' : 'failed'}${tally && !blank(a[`yes_${p}`]) ? `, ${count(a[`yes_${p}`])} to ${count(a[`no_${p}`])}` : ''}`))
  return {
    kind: 'referendum',
    questions: [
      { id: 'date', label: label(w, 'date', 'Date of the referendum'), kind: 'date' },
      ...ids.flatMap((p) => [
        { id: `passed_${p}`, label: `${w.parts[p].option}: did it pass?`, kind: 'choice', options: [['yes', 'Yes, it passed'], ['no', 'No, it failed'], ['none', 'Not on this ballot']] },
        { id: `yes_${p}`, label: `${w.parts[p].option}: "yes" votes`, kind: 'count', optional: true, show: { [`passed_${p}`]: ['yes', 'no'] } },
        { id: `no_${p}`, label: `${w.parts[p].option}: "no" votes`, kind: 'count', optional: true, show: { [`passed_${p}`]: ['yes', 'no'] } },
      ]),
      docs,
    ],
    check: (a) => {
      if (!on(a).length) return ['At least one question must have been on the ballot.']
      const problems = []
      for (const p of on(a)) {
        const name = w.parts[p].option
        if (blank(a[`yes_${p}`]) !== blank(a[`no_${p}`])) { problems.push(`${name}: give both the "yes" and "no" counts, or neither.`); continue }
        if (blank(a[`yes_${p}`])) continue
        const yes = Number(a[`yes_${p}`]), no = Number(a[`no_${p}`])
        if (a[`passed_${p}`] === 'yes' && !(yes > no)) problems.push(`${name}: it passed, but "yes" is not more than "no". Check the counts.`)
        if (a[`passed_${p}`] === 'no' && !(no >= yes)) problems.push(`${name}: it failed, but "yes" is more than "no". Check the counts.`)
      }
      return problems
    },
    banner: (a) => say(w.banner.parts, { date: monthDay(a.date), results: results(a, true) }),
    timeline: (a) => ({
      date: a.date,
      text: say(w.timeline.parts, { date: monthDay(a.date), results: results(a, false) }),
      results: on(a).map((p) => ({ component: w.parts[p].component ?? p, passed: a[`passed_${p}`] === 'yes',
        ...(blank(a[`yes_${p}`]) ? {} : { yes: Number(a[`yes_${p}`]), no: Number(a[`no_${p}`]) }) })),
    }),
  }
}

const referendum = (w, docs) => (w.parts ? byParts(w, docs) : {
  kind: 'referendum',
  questions: [
    { id: 'date', label: label(w, 'date', 'Date of the referendum'), kind: 'date' },
    { id: 'ballot', label: label(w, 'ballot', 'What was voted on?'), kind: 'choice', options: options(w.ballots) },
    { id: 'passed', label: label(w, 'passed', 'Did it pass?'), kind: 'choice', options: [['yes', 'Yes, it passed'], ['no', 'No, it failed']] },
    { id: 'yes', label: label(w, 'yes', '"Yes" votes'), kind: 'count', optional: true },
    { id: 'no', label: label(w, 'no', '"No" votes'), kind: 'count', optional: true },
    ...(w.advisory ? [
      { id: 'high', label: label(w, 'high', 'Non-binding question: "too high"'), kind: 'count', optional: true },
      { id: 'low', label: label(w, 'low', '"Too low"'), kind: 'count', optional: true },
      { id: 'right', label: label(w, 'right', '"Just right"'), kind: 'count', optional: true },
    ] : []),
    { id: 'voters', label: label(w, 'voters', 'Number of people who voted'), kind: 'count', optional: true },
    docs,
  ],
  check: (a) => {
    const problems = []
    const yes = Number(a.yes), no = Number(a.no)
    if (blank(a.yes) !== blank(a.no)) return ['Give both the "yes" and "no" counts, or neither.']
    if (blank(a.yes)) return problems
    if (a.passed === 'yes' && !(yes > no)) problems.push('It passed, but "yes" is not more than "no". Check the counts.')
    if (a.passed === 'no' && !(no >= yes)) problems.push('It failed, but "yes" is more than "no". Check the counts.')
    if (a.voters && yes + no > Number(a.voters)) problems.push('"Yes" and "no" add up to more than the number of people who voted.')
    const adv = ['high', 'low', 'right'].filter((k) => a[k] !== undefined && a[k] !== '')
    if (adv.length && adv.length < 3) problems.push('Give all three non-binding counts, or none.')
    return problems
  },
  banner: (a) => say(w.banner[a.passed === 'yes' ? 'passed' : 'failed'], {
    date: monthDay(a.date), ballot: w.ballots[a.ballot].phrase, tally: blank(a.yes) ? '' : `, ${count(a.yes)} to ${count(a.no)}`,
  }),
  timeline: (a) => ({
    date: a.date,
    text: say(w.timeline[a.passed === 'yes' ? 'passed' : 'failed'], { date: monthDay(a.date), ballot: w.ballots[a.ballot].phrase }),
    ...(blank(a.yes) ? {} : { vote: { yes: Number(a.yes), no: Number(a.no) } }),
    voteLabel: w.ballots[a.ballot].voteLabel,
    ...(a.high !== undefined && a.high !== '' ? { advisory: { high: Number(a.high), low: Number(a.low), right: Number(a.right) } } : {}),
    // A ballot naming its components records their results too.
    ...(w.ballots[a.ballot].components ? { results: w.ballots[a.ballot].components.map((component) => ({ component, passed: a.passed === 'yes', ...(blank(a.yes) ? {} : { yes: Number(a.yes), no: Number(a.no) }) })) } : {}),
  }),
})

// version: { label, questions, kinds: { id: { option, short, label, banner,
// timeline, repeats?, checkAmount?, role?, keyLabel? } }, banner (around a
// kind's banner:
// {date} {what}), amountMismatch ({total} {amount} {difference}) }.
// A kind's banner and timeline have {total}. A kind that repeats (a
// revision) is stored once per date; checkAmount compares the total with
// the latest amount set. A kind's role (and keyLabel) are given to its
// stage, so pages can name it by role (see directives.js).
const version = (w, docs) => ({
  kind: 'version',
  upload: true,
  versionKinds: w.kinds,
  questions: [
    { id: 'date', label: label(w, 'date', 'Date of this version (the meeting or vote it comes from)'), kind: 'date' },
    { id: 'kind', label: label(w, 'kind', 'Which version is this?'), kind: 'choice', options: options(w.kinds) },
    { id: 'expected', label: label(w, 'expected', 'The total you expect, to check the file against'), kind: 'money', optional: true },
    { id: 'explanation', label: label(w, 'explanation', 'What changed, and why (shown on the site with the changes)'), kind: 'longtext', optional: true },
    docs,
  ],
  check: (a, ctx = {}) => {
    if (!ctx.report) return ['Choose the spreadsheet first.']
    const problems = [...ctx.report.checks]
    if (ctx.report.changed.length && ctx.hasPrevious && !String(a.explanation ?? '').trim()) problems.push(`${ctx.report.changed.length} accounts changed. Please say what changed and why.`)
    return problems
  },
  // Shown before saving; they do not block it.
  warn: (a, ctx = {}) => {
    const t = Math.round(ctx.report.total / 100)
    if (w.kinds[a.kind]?.checkAmount && ctx.amount && t !== ctx.amount) {
      return [say(w.amountMismatch, { total: money(t), amount: money(ctx.amount), difference: money(Math.abs(t - ctx.amount)) })]
    }
    return []
  },
  banner: (a, ctx = {}) => say(w.banner, { date: monthDay(a.date), what: say(w.kinds[a.kind].banner, { total: money(ctx.report.total / 100) }) }),
  timeline: (a, ctx = {}) => ({ date: a.date, text: say(w.kinds[a.kind].timeline, { total: money(ctx.report.total / 100) }) }),
  // The stage a version is saved as.
  stage: (a) => {
    const k = w.kinds[a.kind]
    return { id: k.repeats ? `${a.kind}-${a.date}` : a.kind, short: `${k.short}, ${apDate(a.date)}`, label: k.label,
      ...(k.role ? { role: k.role } : {}), ...(k.keyLabel ? { keyLabel: k.keyLabel } : {}) }
  },
})

// amount: { label, questions, banner, timeline, voted, set, reduction,
// increase, step: { short, label }, over (the check when it rises) }.
// Values: {date} {amount}; timeline also {voted} (the vote, or the plain
// verb, from the templates "voted" and "set") and {reduction} (the change
// from the previous amount: ", a reduction of $X" from "reduction" when it
// falls, ", an increase of $X" from "increase" when it rises, else empty;
// the template's {reduction} or {increase} is the difference).
// With parts ({ parts: { id: { option, phrase, component } } }) it asks
// which part the amount is for; templates then have {part}, and the step
// is that component's amount (components.js), compared with its previous
// amount.
// The change from the previous amount, in the type's words.
const change = (w, before, now) => {
  if (!before || now === before) return ''
  return now < before
    ? say(w.reduction, { reduction: money(before - now) })
    : w.increase ? say(w.increase, { increase: money(now - before) }) : ''
}

const amount = (w, docs) => ({
  kind: 'amount',
  questions: [
    { id: 'date', label: label(w, 'date', 'Date of the meeting'), kind: 'date' },
    ...(w.parts ? [{ id: 'part', label: label(w, 'part', 'Which part of the budget?'), kind: 'choice', options: options(w.parts) }] : []),
    { id: 'amount', label: label(w, 'amount', 'Amount'), kind: 'money' },
    { id: 'yes', label: label(w, 'yes', 'Votes in favor'), kind: 'count', optional: true },
    { id: 'no', label: label(w, 'no', 'Votes against'), kind: 'count', optional: true },
    docs,
  ],
  check: (a, ctx = {}) => {
    const problems = []
    if ((a.yes === undefined || a.yes === '') !== (a.no === undefined || a.no === '')) problems.push('Give both vote counts, or neither.')
    return problems
  },
  // More than before is unusual but possible (a board may restore money it
  // cut): a warning to read, kept with the step for the approver, not a
  // problem that blocks saving.
  warn: (a, ctx = {}) => {
    const before = w.parts ? ctx.previousParts?.[w.parts[a.part]?.component ?? a.part] : ctx.previousAmount
    return before && Number(a.amount) > before ? [`This is more than the previous amount (${money(before)}). Make sure it is the amount voted.`] : []
  },
  banner: (a) => say(w.banner, { date: monthDay(a.date), amount: money(a.amount), part: w.parts?.[a.part]?.phrase ?? '' }),
  timeline: (a, ctx = {}) => {
    const before = w.parts ? ctx.previousParts?.[w.parts[a.part]?.component ?? a.part] : ctx.previousAmount
    return {
      date: a.date,
      text: say(w.timeline, {
        date: monthDay(a.date), amount: money(a.amount), part: w.parts?.[a.part]?.phrase ?? '',
        voted: a.yes ? say(w.voted, { yes: a.yes, no: a.no }) : w.set,
        reduction: change(w, before, Number(a.amount)),
      }),
    }
  },
  // The total-only step an amount is saved as.
  step: (a) => {
    const component = w.parts ? w.parts[a.part].component ?? a.part : null
    return { id: `${w.idPrefix ?? 'amount'}-${component ? `${component}-` : ''}${a.date}`, short: say(w.step.short, { date: apDate(a.date), part: w.parts?.[a.part]?.option ?? '' }), label: say(w.step.label, { part: w.parts?.[a.part]?.option ?? '' }),
      ...(component ? { component } : {}) }
  },
})

// meeting: { label, questions, kinds: { id: { option, banner, timeline,
// outcomes? } }, outcome (the outcome question's label) }. A kind with
// outcomes asks which, and takes its timeline from the outcome chosen:
// outcomes: { id: { option, timeline } }. Values: {date}.
const meeting = (w, docs) => {
  const withOutcomes = Object.keys(w.kinds).filter((k) => w.kinds[k].outcomes)
  return {
    kind: 'meeting',
    questions: [
      { id: 'date', label: label(w, 'date', 'Date of the meeting'), kind: 'date' },
      { id: 'kind', label: label(w, 'kind', 'Which meeting?'), kind: 'choice', options: options(w.kinds) },
      ...withOutcomes.map((k) => ({ id: 'outcome', label: w.kinds[k].outcomeLabel, kind: 'choice', show: { kind: [k] }, options: options(w.kinds[k].outcomes) })),
      docs,
    ],
    check: () => [],
    banner: (a) => say(w.kinds[a.kind].banner, { date: monthDay(a.date) }),
    timeline: (a) => {
      const k = w.kinds[a.kind]
      const text = k.outcomes ? (k.outcomes[a.outcome] ?? k.outcomes[k.defaultOutcome] ?? Object.values(k.outcomes).at(-1)).timeline : k.timeline
      return { date: a.date, text: say(text, { date: monthDay(a.date) }) }
    },
  }
}

// announcement: { label, questions, hints, whats: { id: { option, name,
// note?, details (ask time and place), purpose (ask it), happens: { type,
// kind? }, referendum? } }, other (the option for anything else),
// ballots: { id: { option, listing } }, polling (where and when to vote,
// when no time is given), pollingPlace (where, when the time is given) }.
// A what's `happens` names the step that ends its announcement: the type
// (and the meeting kind) recorded when it takes place.
const announcement = (w, docs) => {
  const whats = Object.keys(w.whats)
  const where = (f) => whats.filter((k) => w.whats[k][f])
  const listing = (a) => {
    const when = a.timing === 'later' ? 'To be scheduled' : a.timing === 'by' ? `By ${monthDay(a.when)}` : weekday(a.when)
    const head = [when, blank(a.time) ? '' : a.time.trim()].filter(Boolean).join(', ').replace(/\.$/, '')
    const what = w.whats[a.what]
    const [name, note] = a.what === 'other' ? [String(a.description ?? '').trim().replace(/\.$/, '')] : [what.name, what.note]
    const isVote = !!what?.referendum
    const purpose = !isVote && !blank(a.purpose) ? ` ${a.purpose.trim().replace(/\.$/, '')}` : ''
    const place = blank(a.place) ? '' : `, ${a.place.trim().replace(/\.$/, '')}`
    const more = [
      note,
      isVote && a.ballot ? w.ballots[a.ballot].listing : '',
      isVote && blank(a.place) && a.timing !== 'later' ? (blank(a.time) ? w.polling : w.pollingPlace) : '',
    ].filter(Boolean)
    return { head: `${head}.`, text: [`${name}${purpose}${place}.`, ...more].join(' ') }
  }
  return {
    kind: 'announcement',
    noBanner: true,
    questions: [
      { id: 'date', label: label(w, 'date', 'Date it was announced (the notice, minutes or decision)'), kind: 'date' },
      { id: 'what', label: label(w, 'what', 'What is coming up?'), kind: 'choice', options: [...options(w.whats), ['other', w.other]] },
      { id: 'description', label: label(w, 'description', 'What happens, in a few words'), hint: w.hints?.description, kind: 'text', show: { what: ['other'] } },
      { id: 'timing', label: label(w, 'timing', 'When?'), kind: 'choice', options: [['on', 'On a set date'], ['by', 'By a deadline (for example, from the Charter)'], ['later', 'Not yet scheduled']] },
      { id: 'when', label: label(w, 'when', 'The date'), kind: 'date', show: { timing: ['on', 'by'] } },
      { id: 'time', label: label(w, 'time', 'Time (for example, 7:00 p.m.)'), kind: 'text', optional: true, show: { what: where('details'), timing: ['on'] } },
      { id: 'place', label: label(w, 'place', 'Place (as in the legal notice)'), kind: 'text', optional: true, show: { what: where('details'), timing: ['on'] } },
      { id: 'ballot', label: label(w, 'ballot', 'What is on the ballot, if known?'), kind: 'choice', optional: true, show: { what: where('referendum') }, options: options(w.ballots ?? {}) },
      { id: 'purpose', label: label(w, 'purpose', 'Its purpose, in a few words'), hint: w.hints?.purpose, kind: 'text', optional: true, show: { what: where('purpose') } },
      docs,
    ],
    check: (a) => {
      if (w.whats[a.what]?.referendum && !blank(a.purpose)) return ['A referendum is described by its date, time, place and question only. Please leave "purpose" empty.']
      if (a.what === 'other' && a.timing === 'later') return ['Give the date or the deadline for this step.']
      if (a.timing !== 'later' && !blank(a.when) && a.when < a.date) return ['The meeting or vote is dated before it was announced.']
      return []
    },
    banner: () => null,
    timeline: () => null,
    listing,
    // Has the step this announcement is about been recorded (step: an event)?
    happens: (a, step) => {
      const h = w.whats[a.what]?.happens
      return !!h && step.type === h.type && (!h.kind || step.answers.kind === h.kind)
    },
  }
}

// document: { label, questions }. The documents are listed with the year's
// sources once approved; with a stage, they are cited beside it too.
// The stage question's options are the year's stages (the console fills
// them in).
const document = (w, docs) => ({
  kind: 'document',
  noBanner: true,
  questions: [
    { id: 'date', label: label(w, 'date', 'Date of the document (when it was posted or adopted)'), kind: 'date' },
    { ...docs, optional: false, label: label(w, 'documents', 'The documents (a link, or a file to upload)') },
    { id: 'stage', label: label(w, 'stage', 'The version of the budget it belongs to, if any'), kind: 'stage', optional: true },
  ],
  check: (a) => (linkList(a.documents).length ? [] : ['Give at least one document.']),
  banner: () => null,
  timeline: () => null,
})

// table: { label, sets: { id: { option } } }. The console reads the file
// (a table as JSON, or a sheet: tables.js gridTable) and passes the table
// and its checks in ctx.table; shape problems block saving, sums that do
// not add up are warnings. Once approved, the table joins its set (a newer
// one with the same id takes its place) from the date given.
const tableKind = (w, docs) => ({
  kind: 'table',
  upload: 'table',
  noBanner: true,
  questions: [
    { id: 'date', label: label(w, 'date', 'Date the table was made public (the meeting or document it comes from)'), kind: 'date' },
    { id: 'set', label: label(w, 'set', 'Which group of tables does it belong to?'), kind: 'choice', options: options(w.sets ?? {}) },
    { ...docs, label: label(w, 'documents', 'The document it was transcribed from') },
  ],
  check: (a, ctx = {}) => (!ctx.table ? ['Choose the table file first.'] : ctx.table.problems),
  warn: (a, ctx = {}) => (ctx.table?.findings ?? []).map((f) => f.text.replace(/^table [^:]+: /, '')),
  banner: () => null,
  timeline: () => null,
})

// amounts: { label, parts: { id: { option, phrase, component } }, kinds:
// { id: { option, short, label, banner, timeline } } }. Every part's amount
// at once, as one step named by its kind and date ("adopted-2026-04-06");
// a step may be given its own name (the "label" answer). Templates have
// {date}, {total} and {parts} ("operating $33,161,483 and capital
// $500,000"). A part higher than before is a warning, not a problem.
const amounts = (w, docs) => {
  const ids = Object.keys(w.parts)
  const comp = (p) => w.parts[p].component ?? p
  const list = (items) => (items.length <= 2 ? items.join(' and ') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`)
  const vars = (a) => ({
    date: monthDay(a.date),
    total: money(ids.reduce((s, p) => s + Number(a[`amount_${p}`] ?? 0), 0)),
    parts: list(ids.map((p) => `${w.parts[p].phrase} ${money(a[`amount_${p}`])}`)),
  })
  return {
    kind: 'amounts',
    questions: [
      { id: 'date', label: label(w, 'date', 'Date of the meeting'), kind: 'date' },
      { id: 'kind', label: label(w, 'kind', 'What is this step?'), kind: 'choice', options: options(w.kinds) },
      { id: 'label', label: label(w, 'label', 'Its name on the site, if not the usual one'), kind: 'text', optional: true },
      ...ids.map((p) => ({ id: `amount_${p}`, label: `${w.parts[p].option}: amount`, kind: 'money' })),
      docs,
    ],
    check: () => [],
    warn: (a, ctx = {}) => ids.filter((p) => ctx.previousParts?.[comp(p)] && Number(a[`amount_${p}`]) > ctx.previousParts[comp(p)])
      .map((p) => `${w.parts[p].option} is more than before (${money(ctx.previousParts[comp(p)])}). Is that right?`),
    banner: (a) => say(w.kinds[a.kind].banner, vars(a)),
    timeline: (a) => ({ date: a.date, text: say(w.kinds[a.kind].timeline, vars(a)) }),
    step: (a) => {
      const k = w.kinds[a.kind]
      return { id: `${a.kind}-${a.date}`, short: `${k.short}, ${apDate(a.date)}`, label: blank(a.label) ? k.label : a.label.trim(),
        components: Object.fromEntries(ids.map((p) => [comp(p), Math.round(Number(a[`amount_${p}`]) * 100)])) }
    },
  }
}

// figure: { label, fact (the fact's name), questions, decimals, banner,
// timeline, voted, set }. A body sets a figure: the mill rate, say. The
// value is a fact of the year from the event's date (its timeline entry
// carries { fact: { name, value } }), so derived figures and pages read
// it as they read facts in year.json. Templates have {date}, {value} (with
// `decimals` places) and, in the timeline, {voted} (the vote, from
// "voted", or the plain verb from "set").
const figure = (w, docs) => {
  const shown = (a) => Number(a.value).toFixed(w.decimals ?? 2)
  return {
    kind: 'figure',
    questions: [
      { id: 'date', label: label(w, 'date', 'Date of the meeting'), kind: 'date' },
      { id: 'value', label: label(w, 'value', 'The figure'), kind: 'number' },
      { id: 'yes', label: label(w, 'yes', 'Votes in favor'), kind: 'count', optional: true },
      { id: 'no', label: label(w, 'no', 'Votes against'), kind: 'count', optional: true },
      docs,
    ],
    check: (a) => ((a.yes === undefined || a.yes === '') !== (a.no === undefined || a.no === '') ? ['Give both vote counts, or neither.'] : []),
    banner: (a) => say(w.banner, { date: monthDay(a.date), value: shown(a) }),
    timeline: (a) => ({
      date: a.date,
      text: say(w.timeline, { date: monthDay(a.date), value: shown(a), voted: blank(a.yes) ? w.set : say(w.voted, { yes: a.yes, no: a.no }) }),
      fact: { name: w.fact, value: Number(a.value) },
    }),
  }
}

const KINDS = { referendum, version, amount, amounts, meeting, announcement, document, table: tableKind, figure }

// ---------- an instance's types ----------

// The instance's types, built from its events.json: { id: type }. Each
// type carries its id, label, help and kind.
export const types = (config) => {
  if (config?.format !== 1) throw new Error(`events.json: unknown format ${config?.format} (expected 1)`)
  const docs = { id: 'documents', label: config.documents ?? 'Documents to cite', kind: 'links', optional: true }
  return Object.fromEntries(Object.entries(config.types).map(([id, w]) => {
    const make = KINDS[w.use]
    if (!make) throw new Error(`events.json: ${id} uses an unknown kind "${w.use}"`)
    return [id, { id, label: w.label, help: w.help, ...make(w, docs) }]
  }))
}

// The first type of a kind (an instance has one of each, usually).
export const typeOf = (all, kind) => Object.values(all).find((t) => t.kind === kind)

// A question applies unless its show rule (answer id: allowed values, all
// of them) rules it out. Plain data, so the console form uses it too.
export const applies = (q, answers) => Object.entries(q.show ?? {}).every(([id, values]) => values.includes(answers[id]))

// The answers to questions that apply; the rest are dropped when recording.
export const relevant = (t, answers) => {
  const qs = Object.fromEntries(t.questions.map((q) => [q.id, q]))
  return Object.fromEntries(Object.entries(answers).filter(([id]) => !qs[id] || applies(qs[id], answers)))
}

// Check answers against a type: missing or malformed answers, then the
// type's own checks. Returns a list of problems (empty when all is well).
export const validate = (t, answers, ctx) => {
  if (!t) return ['Unknown event type.']
  const problems = []
  for (const q of t.questions) {
    if (!applies(q, answers)) continue
    const v = answers[q.id]
    if (blank(v)) { if (!q.optional) problems.push(`Please answer: ${q.label}`); continue }
    if (q.kind === 'date' && !/^\d{4}-\d{2}-\d{2}$/.test(v)) problems.push(`${q.label}: not a date`)
    if (q.kind === 'count' && !/^\d+$/.test(String(v))) problems.push(`${q.label}: a whole number, please`)
    if (q.kind === 'money' && !/^\d+(\.\d{1,2})?$/.test(String(v))) problems.push(`${q.label}: an amount in dollars, digits only`)
    if (q.kind === 'number' && !/^\d+(\.\d+)?$/.test(String(v))) problems.push(`${q.label}: a number, digits only`)
    if (q.kind === 'choice' && !q.options.some(([k]) => k === v)) problems.push(`${q.label}: choose one of the options`)
    if (q.kind === 'links') problems.push(...linkProblems(v))
  }
  return problems.length ? problems : t.check(answers, ctx)
}
