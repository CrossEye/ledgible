// Read an instance through readers, so the same code serves the Node build
// (folders on disk, node/load.js) and the Worker (files bundled with it,
// and the year folder in GitHub). The layout of an instance is described in
// node/load.js.
//
// A reader has two async operations on paths relative to its folder:
//   text(path)   the file as a string, or null if there is none
//   list(dir)    the names in a folder ([] if none)
//
// An instance's modules (categories.mjs, lib/directives.mjs, lib/derived.mjs)
// are code, so they come in already loaded: { categories, directives,
// derived }, each a module namespace or null.

import { planYear } from './calendar.js'
import { componentList } from './components.js'
import { checkCategories } from './categories.js'
import { checkLedger } from './checks.js'
import { types } from './events.js'
import { frontMatter } from './page.js'
import { checkTableSet } from './tables.js'
import { assemble, parseCsv } from './year.js'

const base = (f, ext) => f.slice(f.lastIndexOf('/') + 1, f.length - ext.length)

export const readJson = async (reader, p, fallback) => {
  const t = await reader.text(p)
  if (t === null) {
    if (fallback !== undefined) return fallback
    throw new Error(`No file ${p}`)
  }
  return JSON.parse(t)
}

const htmlFiles = async (reader, dir) => {
  const names = (await reader.list(dir)).filter((f) => f.endsWith('.html'))
  return Object.fromEntries(await Promise.all(names.map(async (f) => [base(f, '.html'), await reader.text(`${dir}/${f}`)])))
}

// The framework's templates, with the instance's of the same name in their
// place.
export const loadTemplatesWith = async (fw, inst) => {
  const pick = async (kind) => ({ ...(await htmlFiles(fw, `templates/${kind}`)), ...(await htmlFiles(inst, `templates/${kind}`)) })
  return { layouts: await pick('layouts'), snippets: await pick('snippets') }
}

export const loadCategoriesWith = async (inst, categoriesModule) => {
  if (categoriesModule) return checkCategories(categoriesModule.default, 'categories.mjs')
  // An instance with no account ledger (only totals and tables) needs none.
  return checkCategories(await readJson(inst, 'categories.json', { format: 1, variants: { main: { path: '/', categories: [] } } }), 'categories.json')
}

// The year's transcribed tables, by set: { set: [table, ...] }, checked.
export const loadTablesWith = async (year, dir = 'tables') => {
  const names = (await year.list(dir)).filter((f) => f.endsWith('.json')).sort()
  const out = {}
  for (const f of names) {
    const set = base(f, '.json')
    out[set] = checkTableSet(JSON.parse(await year.text(`${dir}/${f}`)), set).tables
  }
  return out
}

// The year: year.json, the files its stages name, and the console's events.
// A year names its ledger (year.ledger) or uses the first in ledgers.json.
export const loadYearWith = async (year, ledgers = {}) => {
  const config = await readJson(year, 'year.json')
  const ledger = ledgers[config.ledger ?? Object.keys(ledgers)[0]] ?? {}
  const files = {}
  for (const n of new Set(config.stages.map((s) => s.file).filter(Boolean))) {
    const t = await year.text(n)
    if (t === null) throw new Error(`No file ${n}, named by year.json`)
    files[n] = parseCsv(t)
  }
  const events = await readJson(year, 'events.json', [])
  const banner = await readJson(year, 'banner.json', null)
  const checks = checkLedger(await readJson(year, 'checks.json', { checks: [] }), 'checks.json')
  const uploads = (await readJson(year, 'tables-uploaded.json', { uploads: [] })).uploads
  return { year: { ...assemble(config, files, ledger), events, tables: await loadTablesWith(year), uploads, checks }, banner }
}

// A variant's pages: content/<set>/*.md, with content/<set>-<variant>/
// files of the same name in their place.
export const loadPagesWith = async (inst, set, variant) => {
  const dir = `content/${set}`
  const over = variant === 'main' ? null : `${dir}-${variant}`
  const overrides = over ? await inst.list(over) : []
  const pages = []
  for (const f of (await inst.list(dir)).filter((n) => n.endsWith('.md')).sort()) {
    const { meta, body } = frontMatter(await inst.text(`${overrides.includes(f) ? over : dir}/${f}`))
    pages.push({ slug: base(f, '.md'), meta, body })
  }
  return pages
}

export const loadInstanceWith = async ({ fw, inst, year, modules = {}, dir = null }) => {
  const site = await readJson(inst, 'site.json')
  const ledgers = await readJson(inst, 'ledgers.json', {})
  const cats = await loadCategoriesWith(inst, modules.categories)
  const { year: y, banner } = await loadYearWith(year, ledgers)
  const directives = modules.directives
  const eventsConfig = await readJson(inst, 'events.json', null)
  const calendarConfig = await readJson(inst, 'calendar.json', null)
  return {
    dir,
    site, ledgers, cats, year: y, banner,
    templates: await loadTemplatesWith(fw, inst),
    eventsConfig, calendarConfig,
    components: componentList(await readJson(inst, 'components.json', null)),
    plugins: {
      types: eventsConfig ? types(eventsConfig) : {},
      planYear: calendarConfig ? (yr) => planYear(calendarConfig, yr) : null,
      derived: await readJson(inst, 'derived.json', {}),
      derivedKinds: modules.derived?.kinds,
    },
    extra: { directives: directives?.directives, flags: directives?.flags, vars: directives?.vars },
  }
}

// A reader over files held in memory: { 'path/name': text }.
export const memoryReader = (files) => ({
  text: async (p) => files[p] ?? null,
  list: async (dir) => {
    const prefix = dir && dir !== '.' ? `${dir.replace(/\/$/, '')}/` : ''
    return [...new Set(Object.keys(files).filter((f) => f.startsWith(prefix)).map((f) => f.slice(prefix.length).split('/')[0]))].sort()
  },
})

// A reader over a year folder's file interface (node/files.js,
// github-files.js).
export const filesReader = (files) => ({
  text: async (p) => { const b = await files.read(p); return b === null ? null : b.toString('utf8') },
  list: (dir) => files.list(dir),
})

// The console's configuration (types, calendar, workflow, people, ledgers,
// site); readGrid reads an uploaded spreadsheet and differs by host.
export const consoleConfigWith = async (inst, readGrid) => {
  const ledgers = await readJson(inst, 'ledgers.json', {})
  const eventsConfig = await readJson(inst, 'events.json')
  return {
    site: await readJson(inst, 'site.json'),
    types: types(eventsConfig),
    eventsConfig,
    calendar: await readJson(inst, 'calendar.json', null),
    workflow: await readJson(inst, 'workflow.json'),
    people: await readJson(inst, 'people.json'),
    ledgers,
    ledger: Object.values(ledgers)[0] ?? {},
    components: componentList(await readJson(inst, 'components.json', null)),
    readGrid,
  }
}
