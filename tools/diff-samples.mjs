#!/usr/bin/env node
// Where an instance's copies of the framework's samples have drifted from
// the current samples: a copied sample belongs to the instance and may be
// edited, but a fix to the sample does not reach the copy. This lists each
// copy as the same, changed (with the lines that differ), or missing.
//
//   node tools/diff-samples.mjs <instance> [--lines]
//
// Samples: samples/snippets/*.html are copied to templates/snippets/,
// samples/css/*.css to assets/css/.

import { readdir, readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { FRAMEWORK } from '../src/node/load.js'
import { isMain } from '../src/node/main.js'

const PLACES = [['snippets', 'templates/snippets'], ['css', 'assets/css']]

// Lines in one text and not the other, in order (a short report, not a patch).
const changedLines = (a, b) => {
  const as = a.split(/\r?\n/), bs = b.split(/\r?\n/)
  const inB = new Set(bs), inA = new Set(as)
  return [...as.filter((l) => !inB.has(l)).map((l) => `- ${l}`), ...bs.filter((l) => !inA.has(l)).map((l) => `+ ${l}`)]
}

export const diffSamples = async (instance) => {
  const out = []
  for (const [from, to] of PLACES) {
    for (const f of await readdir(join(FRAMEWORK, 'samples', from)).catch(() => [])) {
      const sample = await readFile(join(FRAMEWORK, 'samples', from, f), 'utf8')
      const copy = await readFile(join(instance, to, f), 'utf8').catch(() => null)
      out.push({ sample: `${from}/${f}`, copy: `${to}/${f}`, state: copy === null ? 'not copied' : copy === sample ? 'same' : 'changed', lines: copy === null || copy === sample ? [] : changedLines(sample, copy) })
    }
  }
  return out
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  const lines = args.includes('--lines')
  for (const d of await diffSamples(resolve(args.find((a) => !a.startsWith('--')) ?? '.'))) {
    console.log(`${d.state.padEnd(10)} ${d.copy}${d.state === 'changed' ? ` (${d.lines.length} lines differ)` : ''}`)
    if (lines) for (const l of d.lines) console.log(`    ${l}`)
  }
}
