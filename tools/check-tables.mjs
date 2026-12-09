#!/usr/bin/env node
// List the sums in an instance's transcribed tables that do not add up,
// and whether each is accounted for: mentioned in the table's notes, or by
// a check in the ledger that cites the table. A transcription keeps what is
// printed; this is the list of what still needs a note or a check.
//
//   node tools/check-tables.mjs <instance> [--data dir] [--tolerance 0.01]
//
// Exits 1 when any finding is not accounted for.

import { readFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { sumFindings } from '../src/tables.js'
import { loadTables } from '../src/node/load.js'
import { isMain } from '../src/node/main.js'

export const tableReport = async (dataDir, { tolerance } = {}) => {
  const sets = await loadTables(join(dataDir, 'tables'))
  const checks = JSON.parse(await readFile(join(dataDir, 'checks.json'), 'utf8').catch(() => '{"checks":[]}')).checks
  const cited = new Set(checks.flatMap((k) => k.sources ?? []).filter((s) => typeof s === 'string' && s.startsWith('table:')).map((s) => s.slice(6)))
  const out = []
  for (const [set, tables] of Object.entries(sets)) {
    for (const t of tables) {
      for (const f of sumFindings(t, tolerance != null ? { tolerance } : {})) {
        const noted = (t.notes ?? []).some((n) => n.includes(String(f.printed)) || n.includes(f.printed.toLocaleString('en-US')))
        out.push({ ...f, set, accounted: noted ? 'noted' : cited.has(`${set}#${t.id}`) ? 'checked' : null })
      }
    }
  }
  return out
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args.splice(i, 2)[1] : undefined }
  const data = flag('--data'), tol = flag('--tolerance')
  const instance = resolve(args[0] ?? '.')
  const r = await tableReport(resolve(data ?? join(instance, 'data')), { tolerance: tol != null ? Number(tol) : undefined })
  for (const f of r) console.log(`${f.accounted ? `[${f.accounted}] ` : '[OPEN]    '}${f.set}: ${f.text}`)
  const open = r.filter((f) => !f.accounted).length
  console.log(`${r.length} sums do not add up; ${open} not yet noted or checked.`)
  process.exitCode = open ? 1 : 0
}
