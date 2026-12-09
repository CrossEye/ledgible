// Read an instance folder: its configuration, data, pages, templates and
// modules. The framework's own templates come first; an instance's file of
// the same name replaces one.
//
//   <instance>/
//     site.json              the body, its contacts, documents, texts
//     ledgers.json           how each ledger's accounts are read (optional)
//     components.json        what is voted on separately (optional)
//     derived.json           derived figures (derived.js; optional)
//     categories.json        or categories.mjs (optional without a ledger)
//     data/                  year.json and the files it names; events.json
//                            and banner.json from the console; tables/
//                            <set>.json, transcribed tables (tables.js);
//                            checks.json, the checks ledger (checks.js)
//     content/<set>/         pages (*.md); content/<set>-<variant>/ replaces
//                            a variant's pages of the same name
//     templates/layouts/     *.html
//     templates/snippets/    *.html
//     assets/                copied into every variant's folder
//     events.json            the event types and their wording (events.js)
//     calendar.json          the year's calendar rules (calendar.js)
//     lib/directives.mjs     optional: { directives, flags, vars }

import { access, readdir, readFile } from 'node:fs/promises'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { planYear } from '../calendar.js'
import { componentList } from '../components.js'
import { checkCategories } from '../categories.js'
import { checkLedger } from '../checks.js'
import { types } from '../events.js'
import { frontMatter } from '../page.js'
import { checkTableSet } from '../tables.js'
import { assemble, parseCsv } from '../year.js'

export const FRAMEWORK = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

const exists = (p) => access(p).then(() => true, () => false)
const json = async (p, fallback) => {
  if (fallback !== undefined && !(await exists(p))) return fallback
  return JSON.parse(await readFile(p, 'utf8'))
}
const htmlFiles = async (dir) => {
  const names = (await readdir(dir).catch(() => [])).filter((f) => f.endsWith('.html'))
  return Object.fromEntries(await Promise.all(names.map(async (f) => [basename(f, '.html'), await readFile(join(dir, f), 'utf8')])))
}
const module = async (p) => ((await exists(p)) ? import(pathToFileURL(p).href) : null)

export const loadTemplates = async (instance) => {
  const pick = async (kind) => ({ ...(await htmlFiles(join(FRAMEWORK, 'templates', kind))), ...(await htmlFiles(join(instance, 'templates', kind))) })
  return { layouts: await pick('layouts'), snippets: await pick('snippets') }
}

export const loadCategoriesFile = async (instance) => {
  const mjs = join(instance, 'categories.mjs')
  if (await exists(mjs)) return checkCategories((await import(pathToFileURL(mjs).href)).default, mjs)
  // An instance with no account ledger (only totals and tables) needs none.
  const file = join(instance, 'categories.json')
  return checkCategories(await json(file, { format: 1, variants: { main: { path: '/', categories: [] } } }), file)
}

// The year: year.json, the files its stages name, and the console's events.
// A year names its ledger (year.ledger) or uses the first in ledgers.json.
export const loadYear = async (dataDir, ledgers = {}) => {
  const config = await json(join(dataDir, 'year.json'))
  const ledger = ledgers[config.ledger ?? Object.keys(ledgers)[0]] ?? {}
  const files = {}
  for (const n of new Set(config.stages.map((s) => s.file).filter(Boolean))) files[n] = parseCsv(await readFile(join(dataDir, n), 'utf8'))
  const events = await json(join(dataDir, 'events.json'), [])
  const banner = await json(join(dataDir, 'banner.json'), null)
  const checks = checkLedger(await json(join(dataDir, 'checks.json'), { checks: [] }), join(dataDir, 'checks.json'))
  const uploads = (await json(join(dataDir, 'tables-uploaded.json'), { uploads: [] })).uploads
  return { year: { ...assemble(config, files, ledger), events, tables: await loadTables(join(dataDir, 'tables')), uploads, checks }, banner }
}

// The year's transcribed tables, by set: { set: [table, ...] }, checked.
export const loadTables = async (dir) => {
  const names = (await readdir(dir).catch(() => [])).filter((f) => f.endsWith('.json')).sort()
  const out = {}
  for (const f of names) {
    const set = basename(f, '.json')
    out[set] = checkTableSet(JSON.parse(await readFile(join(dir, f), 'utf8')), set).tables
  }
  return out
}

// A variant's pages: content/<set>/*.md, with content/<set>-<variant>/
// files of the same name in their place.
export const loadPages = async (instance, set, variant) => {
  const dir = join(instance, 'content', set)
  const over = variant === 'main' ? null : `${dir}-${variant}`
  const overrides = over ? await readdir(over).catch(() => []) : []
  const pages = []
  for (const f of (await readdir(dir)).filter((n) => n.endsWith('.md')).sort()) {
    const { meta, body } = frontMatter(await readFile(join(overrides.includes(f) ? over : dir, f), 'utf8'))
    pages.push({ slug: basename(f, '.md'), meta, body })
  }
  return pages
}

export const loadInstance = async (instance, { data } = {}) => {
  const site = await json(join(instance, 'site.json'))
  const ledgers = await json(join(instance, 'ledgers.json'), {})
  const cats = await loadCategoriesFile(instance)
  const { year, banner } = await loadYear(data ?? join(instance, 'data'), ledgers)
  const directives = await module(join(instance, 'lib', 'directives.mjs'))
  const derivedKinds = (await module(join(instance, 'lib', 'derived.mjs')))?.kinds
  const eventsConfig = await json(join(instance, 'events.json'), null)
  const calendarConfig = await json(join(instance, 'calendar.json'), null)
  return {
    dir: instance,
    site, ledgers, cats, year, banner,
    templates: await loadTemplates(instance),
    eventsConfig, calendarConfig,
    components: componentList(await json(join(instance, 'components.json'), null)),
    plugins: {
      types: eventsConfig ? types(eventsConfig) : {},
      planYear: calendarConfig ? (year) => planYear(calendarConfig, year) : null,
      derived: await json(join(instance, 'derived.json'), {}),
      derivedKinds,
    },
    extra: { directives: directives?.directives, flags: directives?.flags, vars: directives?.vars },
  }
}
