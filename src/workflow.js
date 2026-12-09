// Who may do what, and what an update needs before it is published: an
// instance's people.json and workflow.json, evaluated here. Pure functions.
//
// people.json:
//   {
//     "people": [{ "name": "...", "title": "...", "roles": ["superintendent"] }],
//     "delegations": [{ "by": "A", "to": "B", "actions": ["record", "prepare"],
//                       "start": "2027-01-04", "end": "2027-01-15" }],
//     "absences": [{ "who": "A" or a role, "start": "...", "end": "..." }]
//   }
// Dates are inclusive; a missing start or end is open.
//
// workflow.json:
//   {
//     "format": 1,
//     "roles": { "superintendent": "the Superintendent", ... },
//     "actions": {
//       "record": "anyone",                 anyone listed in people.json
//       "prepare": { "roles": ["business-manager", "it-director"] },
//       ...
//     },
//     "delegable": ["record", "prepare"],   actions a person may hand on
//     "approval": {
//       "default": RULE,
//       "<event type>": RULE                an update holding that type
//     }                                     needs this rule too
//   }
//
// The actions: record, prepare, approve (by the approval rules), sendBack
// (anyone who could approve), banner, wording, correct.
//
// A RULE is one of:
//   { "role": "superintendent" }                   one person with the role
//   { "role": ["principal", "assistant-principal"], "count": 2 }
//   { "people": ["A", "B"], "count": 1 }
//   { "anyOf": [RULE, ...] }                       the first that is met
//   { "allOf": [RULE, ...] }
// and any of them may carry
//   "when": { "absent": "superintendent" }         only while that role or
//                                                  person is marked absent
//   "flag": "emergency"                            noted on the update when
//                                                  this is how it was met
//
// Standing rules: no one approves their own update; an approval is a
// person's, counted once; every decision is kept with who, when, under which
// rule, and, when someone acted for another, both names.

const within = (x, date) => (!x.start || x.start <= date) && (!x.end || date <= x.end)
const list = (v) => (Array.isArray(v) ? v : v === undefined ? [] : [v])

export const person = (people, name) => people.people.find((p) => p.name === name) ?? null
export const rolesOf = (people, name) => person(people, name)?.roles ?? []
export const isListed = (people, name) => !!person(people, name)

// Is a person or a role marked absent on a date? A role is absent when an
// absence names it, or when everyone who holds it is absent.
const named = (people, who, date) => (people.absences ?? []).some((a) => a.who === who && within(a, date))
export const isAbsent = (people, who, date) => {
  if (named(people, who, date)) return true
  const holders = people.people.filter((p) => p.roles.includes(who))
  return holders.length > 0 && holders.every((p) => named(people, p.name, date))
}

// May `name` take `action` on `date`, in their own right or for someone who
// delegated it? Returns { ok, for?, reason? }.
export const may = (workflow, people, name, action, date) => {
  if (!isListed(people, name)) return { ok: false, reason: `${name || 'Someone not on the list'} may not do this.` }
  const rule = workflow.actions?.[action]
  const own = (who) => isListed(people, who) && (rule === 'anyone' || list(rule?.roles).some((r) => rolesOf(people, who).includes(r)))
  if (own(name)) return { ok: true }
  if ((workflow.delegable ?? []).includes(action)) {
    const d = (people.delegations ?? []).find((x) => x.to === name && x.actions.includes(action) && within(x, date) && own(x.by))
    if (d) return { ok: true, for: d.by }
  }
  return { ok: false, reason: `${name} may not ${ACTION_WORDS[action] ?? action}.` }
}
const ACTION_WORDS = { record: 'record events', prepare: 'prepare updates', banner: 'post banners', wording: 'edit wording', correct: 'correct steps', approve: 'approve updates' }

// ---------- approval rules ----------

const active = (rule, people, date) => !rule.when?.absent || isAbsent(people, rule.when.absent, date)

// Does a person count toward a leaf rule?
const counts = (rule, people, name) => (rule.people ? rule.people.includes(name) : list(rule.role).some((r) => rolesOf(people, name).includes(r)))

// Evaluate a rule against approvals ([{ by }]): { met, flags }.
export const evaluate = (rule, approvals, people, date) => {
  if (!active(rule, people, date)) return { met: false, flags: [] }
  const flag = rule.flag ? [rule.flag] : []
  if (rule.anyOf) {
    for (const r of rule.anyOf) {
      const e = evaluate(r, approvals, people, date)
      if (e.met) return { met: true, flags: [...flag, ...e.flags] }
    }
    return { met: false, flags: [] }
  }
  if (rule.allOf) {
    const all = rule.allOf.map((r) => evaluate(r, approvals, people, date))
    return all.every((e) => e.met) ? { met: true, flags: [...flag, ...all.flatMap((e) => e.flags)] } : { met: false, flags: [] }
  }
  const n = new Set(approvals.map((a) => a.by).filter((by) => counts(rule, people, by))).size
  return n >= (rule.count ?? 1) ? { met: true, flags: flag } : { met: false, flags: [] }
}

// The leaf rules a person could count toward, among those active.
const leaves = (rule, people, date) => (!active(rule, people, date) ? []
  : rule.anyOf || rule.allOf ? (rule.anyOf ?? rule.allOf).flatMap((r) => leaves(r, people, date)) : [rule])

// The rule an update needs: the default, and the rule for each type of
// event it holds.
export const ruleFor = (workflow, types = []) => {
  const a = workflow.approval ?? {}
  const extra = [...new Set(types)].filter((t) => a[t]).map((t) => a[t])
  return extra.length ? { allOf: [a.default, ...extra].filter(Boolean) } : a.default
}

// Why `name` may not approve `update` (with its rule) on `date`, or null.
export const approvalBlock = (people, name, update, rule, date) => {
  if (update.status !== 'awaiting') return 'This update is not waiting for approval.'
  if (!leaves(rule, people, date).some((r) => counts(r, people, name))) return `${name || 'This person'} is not an approver.`
  if (update.preparedBy === name || update.preparedFor === name) return 'An update must be approved by someone other than the person who prepared it.'
  if ((update.approvals ?? []).some((a) => a.by === name)) return `${name} has already approved this update.`
  return null
}

// Everyone who could approve now, in the rule's order of preference, with
// the flags their approval would bring (an emergency approver).
export const approversFor = (people, update, rule, date) => {
  const order = []
  for (const r of leaves(rule, people, date)) {
    for (const p of people.people) {
      if (counts(r, people, p.name) && !order.some((o) => o.name === p.name) && !approvalBlock(people, p.name, update, rule, date)) {
        order.push({ name: p.name, flags: evaluate(rule, [...(update.approvals ?? []), { by: p.name }], people, date).flags })
      }
    }
  }
  return order
}

// ---------- in plain words ----------

const roleName = (workflow, r) => workflow.roles?.[r] ?? r
const orList = (items) => (items.length <= 2 ? items.join(' or ') : `${items.slice(0, -1).join(', ')} or ${items.at(-1)}`)
const andList = (items) => (items.length <= 2 ? items.join(' and ') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`)
const NUMBERS = ['', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten']

// "Approved by the Superintendent, or, when the Superintendent is absent,
// by any two of: a principal or an assistant principal."
export const describe = (workflow, rule) => {
  const phrase = (r) => {
    const when = r.when?.absent ? `when ${roleName(workflow, r.when.absent)} is absent, ` : ''
    if (r.anyOf) return when + r.anyOf.map(phrase).map((x, i) => (i === 0 ? x : x.startsWith('when ') ? `or, ${x}` : `or ${x}`)).join(', ')
    if (r.allOf) return when + andList(r.allOf.map(phrase))
    const who = r.people ? r.people : list(r.role).map((x) => roleName(workflow, x))
    const n = r.count ?? 1
    const body = n === 1 && who.length === 1 ? `by ${who[0]}` : `by any ${NUMBERS[n] ?? n} of: ${orList(who)}`
    return `${when}${body}${r.flag ? ` (noted as ${r.flag})` : ''}`
  }
  return `Approved ${phrase(rule)}.`
}
