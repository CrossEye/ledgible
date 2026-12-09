#!/usr/bin/env node
// Start a new instance: a folder of configuration and content, with no
// framework code, that builds at once. Its pages, wording, people and
// workflow are starting points (samples/starter), to be edited.
//
//   node tools/new-instance.mjs <folder> --name "Town of Andover" [--short Andover]
//        --year 2027-28 [--baseline 13047349] [--proposer "the Town Administrator"]
//        [--adopter "the Board of Finance"] [--parts "town:Town budget,aes:AES budget"]
//        [--accent "#2f5d8a"] [--account "^\d{3}-\d{5}$"] [--example 123-45678]
//
//   --year       the budget year ("2027-28")
//   --baseline   the year before's adopted budget, in dollars (default 0:
//                set it in data/year.json before showing figures)
//   --proposer   who proposes the budget; --adopter, who adopts it
//   --parts      what is voted on separately (id:name, comma-separated);
//                one part, "budget", by default
//   --account    the ledger's account number pattern, with --example; with
//                none, the instance starts with no ledger (totals only)
//
// The folder must not exist, or be empty. Writes package.json, site.json,
// components.json, events.json, calendar.json, people.json, workflow.json,
// ledgers.json (with --account), data/year.json, content/pages/,
// assets/css/theme.css and .gitignore, then builds the site once to check.

import { cp, mkdir, readdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { build } from '../src/node/build.js'
import { FRAMEWORK } from '../src/node/load.js'
import { isMain } from '../src/node/main.js'

const previous = (year) => {
  const y = Number(year.slice(0, 4))
  return `${y - 1}-${String(y).slice(2)}`
}
const dash = (year) => year.replace('-', '–')

// Generic event wording, with the body's names.
export const starterEvents = ({ proposer, adopter, parts }) => {
  const many = parts.length > 1
  const partsOf = (phrase) => Object.fromEntries(parts.map((p) => [p.id, { option: p.name, phrase: phrase(p), component: p.id }]))
  return {
    format: 1,
    documents: 'Documents to cite (minutes, notices, results, the budget)',
    types: {
      version: {
        use: 'version',
        label: 'New version of the budget (spreadsheet)',
        help: ['A full version of the budget, every account, from a spreadsheet.', 'version'],
        kinds: {
          proposed: { option: `The budget proposed by ${proposer}`, short: 'Proposed', label: 'Proposed budget',
            banner: `${proposer} proposed a budget of {total}`, timeline: `${cap(proposer)} proposed a budget of {total}.` },
          adopted: { option: `The budget adopted by ${adopter}`, short: 'Adopted', label: 'Adopted budget', role: 'request', keyLabel: `the budget ${adopter} adopted`,
            banner: `${adopter} adopted a budget of {total}`, timeline: `${cap(adopter)} adopted a budget of {total}.` },
          revised: { option: 'A revision', short: 'Revised', label: 'Revised budget', repeats: true,
            banner: `${adopter} revised the budget to {total}`, timeline: `${cap(adopter)} revised the budget to {total}.` },
          final: { option: 'The final budget', short: 'Final', label: 'Final budget', checkAmount: true,
            banner: 'the final budget of {total} was set', timeline: 'The final budget is {total}.' },
        },
        banner: 'On {date}, {what}. Details will be published soon.',
        amountMismatch: 'This adds up to {total}, but the amount set was {amount} (a difference of {difference}).',
      },
      amount: {
        use: 'amount',
        label: `${cap(adopter)} sets an amount`,
        help: [`An amount set by ${adopter}, without the accounts: after a referendum, for example.`, 'amount'],
        ...(many ? { parts: partsOf((p) => `the ${p.name}`) } : {}),
        banner: `On {date}, ${adopter} set ${many ? '{part}' : 'the budget'} at {amount}. Details will be published soon.`,
        timeline: `${cap(adopter)}{voted} ${many ? '{part}' : 'the budget'} at {amount}{reduction}.`,
        voted: ' voted {yes} to {no} to set', set: ' set', reduction: ', a reduction of {reduction}',
        idPrefix: 'amount',
        step: { short: many ? '{part}, {date}' : 'Amount set, {date}', label: many ? '{part}, as set' : 'Amount set' },
      },
      referendum: many ? {
        use: 'referendum', label: 'Referendum result',
        help: ['The result of a referendum: for each question on the ballot, whether it passed, and the yes and no votes.', 'referendum'],
        parts: partsOf((p) => `the ${p.name}`),
        banner: { parts: 'At the {date} referendum, {results}. Details will be published soon.' },
        timeline: { parts: 'At referendum, {results}.' },
      } : {
        use: 'referendum', label: 'Referendum result',
        help: ['The result of a budget referendum.', 'referendum'],
        ballots: { budget: { option: 'The budget', phrase: 'the budget', voteLabel: 'Budget', components: [parts[0].id] } },
        banner: { passed: 'Voters approved the budget at the {date} referendum{tally}. Details will be published soon.', failed: 'At the {date} referendum, the budget failed{tally}. Next steps will be published soon.' },
        timeline: { passed: 'At referendum, the budget passed.', failed: 'At referendum, the budget failed.' },
      },
      meeting: {
        use: 'meeting', label: 'Meeting or public hearing',
        help: ['A step that does not change the figures: a public hearing, a budget meeting.', 'meeting'],
        kinds: {
          hearing: { option: 'A public hearing on the budget', banner: 'On {date}, a public hearing was held on the budget. Details will be published soon.', timeline: 'A public hearing was held on the budget.' },
          meeting: { option: 'A budget meeting', banner: 'On {date}, a budget meeting was held. Details will be published soon.', timeline: 'A budget meeting was held.' },
        },
      },
      upcoming: {
        use: 'announcement', label: 'Announce a meeting or vote',
        help: ['A meeting or vote that is coming, for "What happens next".', 'announce'],
        whats: {
          hearing: { option: 'A public hearing', name: 'Public hearing on the budget', details: true, purpose: true, happens: { type: 'meeting', kind: 'hearing' } },
          meeting: { option: 'A budget meeting', name: 'Budget meeting', details: true, purpose: true, happens: { type: 'meeting', kind: 'meeting' } },
          referendum: { option: 'A referendum', name: 'Budget referendum', details: true, referendum: true, happens: { type: 'referendum' } },
        },
        other: 'Another step with a date or deadline',
        ballots: { budget: { option: 'The budget', listing: 'The question: whether to approve the budget.' } },
        polling: 'The polling places and hours will be in the legal notice.',
        pollingPlace: 'The polling places will be in the legal notice.',
      },
      table: { use: 'table', label: 'Add a transcribed table', help: ['A table transcribed from a budget document, as printed.', 'tables'], sets: { tables: { option: 'Budget tables' } } },
      document: { use: 'document', label: 'Add a document', help: ['A posted document to list on its own.', 'documents'] },
    },
  }
}
const cap = (s) => s[0].toUpperCase() + s.slice(1)

const json = (v) => `${JSON.stringify(v, null, 2)}\n`

export const newInstance = async (dir, o) => {
  const target = resolve(dir)
  const existing = await readdir(target).catch(() => [])
  if (existing.length) throw new Error(`${dir} is not empty`)
  for (const k of ['name', 'year']) if (!o[k]) throw new Error(`--${k} is required`)
  if (!/^\d{4}-\d{2}$/.test(o.year)) throw new Error('--year looks like 2027-28')
  const parts = (o.parts ?? 'budget:Budget').split(',').map((x) => { const [id, ...name] = x.split(':'); return { id: id.trim(), name: name.join(':').trim() || id.trim(), short: name.join(':').trim() || id.trim() } })
  const proposer = o.proposer ?? 'the administration'
  const adopter = o.adopter ?? 'the Board'
  const fill = (s) => s.replace(/%NAME%/g, o.name).replace(/%ACCENT%/g, o.accent ?? '#2f5d8a')
  const starter = join(FRAMEWORK, 'samples', 'starter')
  await mkdir(target, { recursive: true })
  for (const f of await readdir(starter, { recursive: true, withFileTypes: true })) {
    if (!f.isFile()) continue
    const from = join(f.parentPath ?? f.path, f.name)
    const to = join(target, relative(starter, from))
    await mkdir(join(to, '..'), { recursive: true })
    await writeFile(to, fill(await readFile(from, 'utf8')))
  }
  const ledger = o.account ? { expenditures: { label: 'Expenditures', account: o.account, ...(o.example ? { example: o.example } : {}) } } : null
  const files = {
    'package.json': json({ name: `ledgible-${relative(join(target, '..'), target)}`, version: '0.0.0', private: true, type: 'module',
      scripts: { build: 'node node_modules/ledgible/src/node/build.js .', console: 'node node_modules/ledgible/src/node/console.js . --open', check: 'node node_modules/ledgible/tools/check-static.mjs dist' },
      dependencies: { ledgible: 'file:../ledgible' } }),
    'site.json': json({ name: o.name, short: o.short ?? o.name, ...(o.home ? { home: o.home } : {}), documents: { groups: {} }, text: {} }),
    'components.json': json({ components: parts }),
    'events.json': json(starterEvents({ proposer, adopter, parts })),
    ...(ledger ? { 'ledgers.json': json(ledger) } : {}),
    'data/year.json': json({
      year: o.year, title: `${dash(o.year)} Budget`,
      stages: [{ id: 'baseline', short: `${dash(previous(o.year))} adopted`, period: dash(previous(o.year)), label: `${dash(previous(o.year))} adopted budget`, history: true, baseline: true,
        ...(parts.length > 1 ? { components: Object.fromEntries(parts.map((p) => [p.id, 0])) } : { total: Math.round(Number(o.baseline ?? 0) * 100) }) }],
      summarySteps: [], sources: {}, snapshots: [],
    }),
    '.gitignore': 'node_modules/\ndist/\nwork/\nprivate/\n.env\n.credentials/\n',
  }
  for (const [p, text] of Object.entries(files)) {
    await mkdir(join(target, p, '..'), { recursive: true })
    await writeFile(join(target, p), text)
  }
  // The new instance builds, with the framework it was made from.
  const results = await build(target, { out: join(target, 'dist'), today: new Date().toISOString().slice(0, 10) })
  return { dir: target, pages: results[0].pages }
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  const opts = {}
  for (let i = 0; i < args.length; i++) if (args[i].startsWith('--')) opts[args[i].slice(2)] = args[++i]
  const dir = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--')))
  if (!dir) { console.error('usage: new-instance.mjs <folder> --name "..." --year 2027-28 [options]'); process.exit(2) }
  const r = await newInstance(dir, opts)
  console.log(`Made ${r.dir}: ${r.pages} pages built into dist/. Next: npm install ../ledgible there, then edit site.json, events.json, people.json and the pages.`)
}
