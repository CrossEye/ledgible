// An instance's console configuration, and a store on a year folder of it.

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { componentList } from '../components.js'
import { store } from '../console/store.js'
import { types } from '../events.js'
import { accountTest } from '../year.js'
import { localFolder } from './files.js'
import { readGrid } from './read-grid.js'

const json = async (p, fallback) => readFile(p, 'utf8').then(JSON.parse, (e) => {
  if (e.code === 'ENOENT' && fallback !== undefined) return fallback
  throw e
})

// { types, calendar, workflow, people, ledger, ledgers, site, readGrid }
export const consoleConfig = async (instance) => {
  const ledgers = await json(join(instance, 'ledgers.json'), {})
  return {
    site: await json(join(instance, 'site.json')),
    types: types(await json(join(instance, 'events.json'))),
    eventsConfig: await json(join(instance, 'events.json')),
    calendar: await json(join(instance, 'calendar.json'), null),
    workflow: await json(join(instance, 'workflow.json')),
    people: await json(join(instance, 'people.json')),
    ledgers,
    ledger: Object.values(ledgers)[0] ?? {},
    components: componentList(await json(join(instance, 'components.json'), null)),
    readGrid,
  }
}

// A store on a year folder.
export const openYear = async (instance, dir, config) => store(localFolder(dir), config ?? await consoleConfig(instance))

export { accountTest }
