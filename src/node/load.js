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
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { loadCategoriesWith, loadInstanceWith, loadPagesWith, loadTablesWith, loadTemplatesWith, loadYearWith } from '../load.js'

export const FRAMEWORK = join(dirname(fileURLToPath(import.meta.url)), '..', '..')

const exists = (p) => access(p).then(() => true, () => false)

// A reader (../load.js) over a folder on disk.
export const folderReader = (dir) => ({
  text: (p) => readFile(join(dir, p), 'utf8').catch((e) => (e.code === 'ENOENT' ? null : Promise.reject(e))),
  list: (p) => readdir(join(dir, p)).catch(() => []),
})

const module = async (p) => ((await exists(p)) ? import(pathToFileURL(p).href) : null)

// An instance's modules: code, so imported here rather than read.
export const loadModules = async (instance) => ({
  categories: await module(join(instance, 'categories.mjs')),
  directives: await module(join(instance, 'lib', 'directives.mjs')),
  derived: await module(join(instance, 'lib', 'derived.mjs')),
})

export const loadTemplates = (instance) => loadTemplatesWith(folderReader(FRAMEWORK), folderReader(instance))
export const loadCategoriesFile = async (instance) => loadCategoriesWith(folderReader(instance), (await loadModules(instance)).categories)
export const loadYear = (dataDir, ledgers = {}) => loadYearWith(folderReader(dataDir), ledgers)
export const loadTables = (dir) => loadTablesWith(folderReader(dir), '.')
export const loadPages = (instance, set, variant) => loadPagesWith(folderReader(instance), set, variant)

export const loadInstance = async (instance, { data } = {}) => loadInstanceWith({
  fw: folderReader(FRAMEWORK),
  inst: folderReader(instance),
  year: folderReader(data ?? join(instance, 'data')),
  modules: await loadModules(instance),
  dir: instance,
})
