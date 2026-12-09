#!/usr/bin/env node
// Check transcribed tables (docs/transcription.md): a table set
// ({ "tables": [...] }) or a single table, in any file. Shape problems (a bad
// id, an unknown kind, text where a figure belongs, a private source) are
// errors; sums that do not add up are listed, with whether a note covers
// them.
//
//   node tools/validate-tables.mjs <file.json> [more...] [--tolerance 3]
//
// Exits 1 on any shape problem, or a sum no note accounts for.

import { readFile } from 'node:fs/promises'
import { sumFindings, validateTable } from '../src/tables.js'
import { isMain } from '../src/node/main.js'

// A source must be public: a document's name, page and address, never a
// path on someone's computer.
const sourceProblems = (t) => [t.source ?? []].flat().flatMap((s) => [
  ...(s.file ? [`table ${t.id}: its source has a file path ("${s.file}"); cite the published document (doc, page, url)`] : []),
  ...(/(^|[\\/])private[\\/]|^[a-z]:[\\/]|^\//i.test(String(s.url ?? '')) ? [`table ${t.id}: its source address is not public ("${s.url}")`] : []),
  ...(!s.doc ? [`table ${t.id}: its source does not name the document`] : []),
])

export const validateFile = (value, { tolerance } = {}) => {
  const tables = value.tables ?? [value]
  const ids = new Set()
  const problems = []
  const findings = []
  for (const t of tables) {
    if (ids.has(t.id)) problems.push(`table ${t.id}: two tables have this id`)
    ids.add(t.id)
    problems.push(...validateTable(t), ...sourceProblems(t))
    if (!t.date && !t.stage) problems.push(`table ${t.id}: give it a date or a stage, so it shows from the right day`)
    // A note accounts for a sum when it names the row or gives the figure.
    for (const f of sumFindings(t, tolerance != null ? { tolerance } : {})) {
      const noted = (t.notes ?? []).some((n) => (String(f.row).length > 2 && n.includes(String(f.row))) || n.includes(String(f.printed)) || n.includes(f.printed.toLocaleString('en-US')))
      findings.push({ ...f, noted })
    }
  }
  return { tables: tables.length, problems, findings }
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  const i = args.indexOf('--tolerance')
  const tolerance = i >= 0 ? Number(args.splice(i, 2)[1]) : undefined
  let bad = 0
  for (const file of args) {
    const r = validateFile(JSON.parse(await readFile(file, 'utf8')), { tolerance })
    console.log(`${file}: ${r.tables} tables, ${r.problems.length} problems, ${r.findings.length} sums that do not add up`)
    for (const p of r.problems) console.log(`  PROBLEM  ${p}`)
    for (const f of r.findings) console.log(`  SUM      ${f.noted ? '(noted) ' : ''}${f.text}`)
    bad += r.problems.length + r.findings.filter((f) => !f.noted).length
  }
  process.exitCode = bad ? 1 : 0
}
