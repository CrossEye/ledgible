// True when the module at `url` is the script node was started with, even
// when it was reached through a link (an instance's node_modules/ledgible).

import { realpathSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

export const isMain = (url) => {
  if (!process.argv[1]) return false
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(url)) } catch { return false }
}
