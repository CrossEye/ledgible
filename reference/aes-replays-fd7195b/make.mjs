// How this reference was made (Dec. 8, 2026), kept for the record. Run from
// Andover/aes/comms-demo at commit fd7195b, which it only reads:
//
//   node ../../budget-sites/ledgible/reference/aes-replays-fd7195b/make.mjs
//
// For each replay script and the demo script: the year folder as the
// console's store leaves it, and the site built from it as of a fixed date
// (both category variants). Replays build the draft, as tools/replay.mjs
// does; the demo builds the published site, as the console serves it.

import { mkdir, rm } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

// comms-demo's own modules, from the folder this is run in.
const from = (p) => import(pathToFileURL(resolve(p)).href)
const { replay } = await from('tools/replay.mjs')
const { readScript, runDemo } = await from('tools/demo.mjs')
const { build } = await from('src/build.js')
const { loadCategories } = await from('src/categories.js')

const OUT = resolve(import.meta.dirname)
const TODAY = '2026-12-08'

const buildAll = async (data, out, published) => {
  const cats = await loadCategories()
  for (const [name, v] of Object.entries(cats.variants)) {
    await build({ data, out: name === 'main' ? out : join(out, v.path), variant: name, today: TODAY, published })
  }
}

for (const y of ['2025-26', '2026-27']) {
  const dir = join(OUT, `replay-${y}`, 'year')
  await replay(`test/replay/${y}.json`, { out: dir, buildSite: false, log: () => {} })
  await buildAll(dir, join(OUT, `replay-${y}`, 'site'), false)
  console.log(`replay ${y}: done`)
}

const script = await readScript('demo/2025-26.json')
const dir = join(OUT, 'demo-2025-26', 'year')
await rm(dir, { recursive: true, force: true })
await mkdir(dir, { recursive: true })
await runDemo(script, dir)
await buildAll(dir, join(OUT, 'demo-2025-26', 'site'), true)
console.log('demo 2025-26: done')
