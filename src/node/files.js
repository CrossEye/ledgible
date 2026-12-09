// The store's view of a year folder: a few async operations on paths
// relative to it. A local folder now; a GitHub repository later (Phase 7)
// implements the same interface.
//
//   read(path)          Buffer, or null if there is no such file
//   write(path, data)   string or Buffer; folders are made as needed
//   remove(path)
//   list(dir)           names in a folder ([] if none)

import { mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

export const localFolder = (dir) => ({
  dir,
  read: (p) => readFile(join(dir, p)).catch((e) => (e.code === 'ENOENT' ? null : Promise.reject(e))),
  write: async (p, data) => {
    await mkdir(dirname(join(dir, p)), { recursive: true })
    await writeFile(join(dir, p), data)
  },
  remove: (p) => rm(join(dir, p), { force: true }),
  list: (p = '.') => readdir(join(dir, p)).catch(() => []),
})
