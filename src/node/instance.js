// An instance's console configuration, and a store on a year folder of it.

import { store } from '../console/store.js'
import { consoleConfigWith } from '../load.js'
import { accountTest } from '../year.js'
import { localFolder } from './files.js'
import { folderReader } from './load.js'
import { readGrid } from './read-grid.js'

// { types, calendar, workflow, people, ledger, ledgers, site, readGrid }
export const consoleConfig = (instance) => consoleConfigWith(folderReader(instance), readGrid)

// A store on a year folder.
export const openYear = async (instance, dir, config) => store(localFolder(dir), config ?? await consoleConfig(instance))

export { accountTest }
