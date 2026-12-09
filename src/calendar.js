// The year's calendar, from the rules of a charter or statute, as data (an
// instance's calendar.json). "Set up the year" drafts its items as
// announcements; the console's calendar card then offers, for each one, to
// add details as they become known and to record it when it happens. Pure
// functions.
//
// The budget for fiscal year "2026-27" is made in the spring of 2026, so a
// rule's dates fall in the first year named.
//
//   {
//     "format": 1,
//     "citation": { "title": "Town Charter, §{section}", "url": ".../#Section{section}" },
//     "items": [
//       { "key": "adopt", "label": "...", "section": "802B",
//         "announce": { "what": "boe", "timing": "by", "when": { "month": 2, "day": 15 }, ... },
//         "record": { "type": "budgetVersion", "kind": "approved" },
//         "ifFails": false },
//       ...
//     ]
//   }
//
// A date rule ("when") is one of:
//   { "month": 2, "day": 15 }                       February 15
//   { "month": 6, "day": 30, "days": -85 }          85 days before June 30
//   { "month": 5, "weekday": "Monday", "nth": 1, "days": 1 }
//                                                   the Tuesday after the
//                                                   first Monday in May
//   { "after": "referendum", "days": 7 }            a week after another item
// An item's "record" says which step records it: a type, its kind, and
// which one it is (nth: the second referendum).

const iso = (d) => d.toISOString().slice(0, 10)
const plus = (date, days) => { const d = new Date(`${date}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return iso(d) }
const pad = (n) => String(n).padStart(2, '0')
const WEEKDAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']

export const ruleDate = (rule, year, known = {}) => {
  const y = Number(String(year).slice(0, 4))
  const days = rule.days ?? 0
  if (rule.after) {
    if (!known[rule.after]) throw new Error(`calendar: "${rule.after}" has no date yet`)
    return plus(known[rule.after], days)
  }
  if (rule.weekday) {
    const want = WEEKDAYS.indexOf(rule.weekday.toLowerCase())
    if (want < 0) throw new Error(`calendar: unknown weekday ${rule.weekday}`)
    const first = new Date(`${y}-${pad(rule.month)}-01T12:00:00Z`).getUTCDay()
    const day = 1 + ((want - first + 7) % 7) + 7 * ((rule.nth ?? 1) - 1)
    return plus(`${y}-${pad(rule.month)}-${pad(day)}`, days)
  }
  return plus(`${y}-${pad(rule.month)}-${pad(rule.day)}`, days)
}

// The year's items, each with its announcement's answers worked out: dates
// from the rules, and the citation as a document.
export const planYear = (config, year) => {
  const known = {}
  const cite = (s) => (s && config.citation ? [{ title: config.citation.title.replace('{section}', s), url: config.citation.url.replace('{section}', s) }] : [])
  return config.items.map((it) => {
    const when = it.announce?.when && typeof it.announce.when === 'object' ? ruleDate(it.announce.when, year, known) : it.announce?.when
    if (when) known[it.key] = when
    const announce = it.announce ? { ...it.announce, ...(when ? { when } : {}), documents: cite(it.section) } : null
    const { section, ...rest } = it
    return { ...rest, ...(section ? { charter: section } : {}), announce }
  })
}

// Where each planned item stands, from the year's recorded events: the
// latest announcement of it (by plan key), and the step that recorded it.
export const planStatus = (plan, events) => plan.map((it) => {
  const announced = events.filter((e) => e.plan === it.key).at(-1) ?? null
  const steps = events.filter((e) => e.type === it.record.type && !e.replaces && (!it.record.kind || e.answers.kind === it.record.kind))
    .sort((a, b) => a.answers.date.localeCompare(b.answers.date))
  const done = steps[(it.record.nth ?? 1) - 1] ?? null
  return { ...it, announced, done }
})
