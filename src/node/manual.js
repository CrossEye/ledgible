// The console's manual. An instance's console/help.md is used as it is;
// otherwise the framework's console/help.md, with these filled in from the
// instance's configuration:
//   [[roles]]            who may do what (people.json, workflow.json)
//   [[approval]]         the approval rule in plain words
//   [[calendar]]         the year's calendar items (calendar.json)
//   [[types]]            a section for each event type: its help text and
//                        its questions, with each question's help; section
//                        ids are the types' help anchors, so the console's
//                        help buttons link to them
//   [[account-example]]  " (like 002-101-1000-0000)", from the ledger

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { describe, may, ruleFor } from '../workflow.js'
import { FRAMEWORK } from './load.js'

// A type whose help anchor the manual already has (its own section on the
// subject) gets a section of its own id, so no id is used twice.
export const typeSections = (cfg, taken = new Set()) => Object.entries(cfg.types).map(([id, t]) => {
  const [text, wanted] = t.help ?? ['', id]
  const anchor = taken.has(wanted) ? `type-${id}` : wanted
  const qh = cfg.eventsConfig?.questionHelp ?? {}
  const qs = t.questions.filter((q) => q.id !== 'documents').map((q) => {
    const h = qh[`${id}.${q.id}`] ?? qh[q.id]
    return `  - **${q.label}**${q.optional ? ' (optional)' : ''}${h ? `: ${h[0]}` : ''}`
  })
  return `### ${t.label} ### {#${anchor}}\n\n${text}\n\n${qs.join('\n')}\n`
}).join('\n\n')

const ACTIONS = [['record', 'record steps'], ['prepare', 'send updates for approval'], ['wording', 'edit wording'], ['correct', 'correct steps'], ['banner', 'post banners']]

export const rolesTable = (cfg, date = new Date().toISOString().slice(0, 10)) => {
  const rows = cfg.people.people.map((p) => [p.name, p.title ?? '', ACTIONS.filter(([a]) => may(cfg.workflow, cfg.people, p.name, a, date).ok).map(([, w]) => w).join(', ') || 'approve only'])
  const w = [0, 1, 2].map((i) => Math.max(...rows.map((r) => r[i].length), ['Who', 'Title', 'May'][i].length))
  const line = (r) => `| ${r.map((c, i) => c.padEnd(w[i])).join(' | ')} |`
  return [line(['Who', 'Title', 'May']), `| ${w.map((n) => '-'.repeat(n)).join(' | ')} |`, ...rows.map(line)].join('\n')
}

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const ORDINALS = ['', 'first', 'second', 'third', 'fourth', 'fifth']
const ruleText = (rule, labels) => {
  const days = rule.days ?? 0
  const shift = (base) => (days === 0 ? base : `${Math.abs(days)} ${Math.abs(days) === 1 ? 'day' : 'days'} ${days < 0 ? 'before' : 'after'} ${base}`)
  if (rule.after) return shift(labels[rule.after] ?? rule.after)
  if (rule.weekday) return shift(`the ${ORDINALS[rule.nth ?? 1]} ${rule.weekday} in ${MONTHS[rule.month - 1]}`)
  return shift(`${MONTHS[rule.month - 1]} ${rule.day}`)
}

export const calendarList = (cfg) => {
  if (!cfg.calendar) return 'This site has no calendar set up.'
  const labels = Object.fromEntries(cfg.calendar.items.map((it) => [it.key, it.label.replace(/^The /, 'the ')]))
  return cfg.calendar.items.map((it) => {
    const a = it.announce
    const when = !a ? 'when it happens' : a.timing === 'later' ? `to be scheduled${a.purpose ? ` (${a.purpose})` : ''}` : `${a.timing === 'by' ? 'by ' : ''}${typeof a.when === 'object' ? ruleText(a.when, labels) : a.when}`
    return `  - **${it.label}**: ${when}${it.section ? ` (§${it.section})` : ''}${it.ifFails ? '. Only if a vote fails.' : '.'}`
  }).join('\n')
}

export const manualText = async (instance, cfg) => {
  const own = await readFile(join(instance, 'console', 'help.md'), 'utf8').catch(() => null)
  if (own) return own
  const base = await readFile(join(FRAMEWORK, 'console', 'help.md'), 'utf8')
  return base
    .replace('[[roles]]', rolesTable(cfg))
    .replace('[[approval]]', describe(cfg.workflow, ruleFor(cfg.workflow)))
    .replace('[[calendar]]', calendarList(cfg))
    .replace('[[types]]', typeSections(cfg, new Set([...base.matchAll(/\{#([\w-]+)\}/g)].map((m) => m[1]))))
    .replace('[[account-example]]', cfg.ledger?.example ? ` (like ${cfg.ledger.example})` : '')
}
