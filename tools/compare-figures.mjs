#!/usr/bin/env node
// Every figure on a reference site's pages must appear on the built site's
// page of the same path: the test that a site moved to Ledgible says what
// the old one said, whatever its wording and markup.
//
//   node tools/compare-figures.mjs <reference> <built> [--pages a,b] [--show 5]
//        [--drop-notes]
//
// Pages are folders with an index.html (and the root's index.html). Only
// each page's <main> is read. Figures: dollar amounts ($1,234, $32.58M,
// $331K), percents (4.77%), and counts with thousands separators (1,767).
// A figure the reference shows twice must appear twice. Exits 1 when any
// is missing.

import { readdir, readFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { isMain } from '../src/node/main.js'

const ENTITIES = { '&ndash;': '–', '&mdash;': '—', '&minus;': '−', '&nbsp;': ' ', '&amp;': '&', '&#36;': '$', '&#39;': "'", '&quot;': '"' }
// dropNotes: leave out table notes (<details class="table-notes">), for a
// reference that showed notes its pages asked to hide.
export const textOf = (html, { dropNotes = false } = {}) => {
  const all = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/)?.[1] ?? html
  const main = dropNotes ? all.replace(/<details class="table-notes">[\s\S]*?<\/details>/g, ' ') : all
  return main
    .replace(/<script[\s\S]*?<\/script>/g, ' ')
    .replace(/<(text|tspan)[^>]*>/g, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&[a-z]+;|&#\d+;/g, (e) => ENTITIES[e] ?? ' ')
    .replace(/\s+/g, ' ')
}

// Signs are dropped: one site writes −$42K, another ($42K).
export const figuresOf = (text) => (text.match(/\$\d[\d,]*(?:\.\d+)?[MK]?\b|\d+(?:\.\d+)?%|\b\d{1,3}(?:,\d{3})+\b/g) ?? [])
  .map((f) => f.replace(/\.$/, ''))

const count = (list) => list.reduce((m, f) => m.set(f, (m.get(f) ?? 0) + 1), new Map())

const pagesIn = async (dir) => (await readdir(dir, { recursive: true, withFileTypes: true }))
  .filter((d) => d.isFile() && d.name === 'index.html')
  .map((d) => relative(dir, join(d.parentPath ?? d.path, d.name)).split(sep).join('/'))

export const compareFigures = async (refDir, builtDir, { pages, dropNotes = false } = {}) => {
  const list = pages ?? (await pagesIn(refDir)).filter((p) => !/^\d{4}-\d{2}-\d{2}\//.test(p))
  const out = []
  for (const p of list) {
    const ref = count(figuresOf(textOf(await readFile(join(refDir, p), 'utf8'), { dropNotes })))
    const built = await readFile(join(builtDir, p), 'utf8').then((h) => count(figuresOf(textOf(h))), () => null)
    if (!built) { out.push({ page: p, missingPage: true, missing: [...ref.keys()] }); continue }
    const missing = [...ref].filter(([f, n]) => (built.get(f) ?? 0) < n).map(([f, n]) => `${f}${n > 1 ? ` (${built.get(f) ?? 0} of ${n})` : ''}`)
    out.push({ page: p, figures: [...ref.values()].reduce((a, b) => a + b, 0), missing })
  }
  return out
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args.splice(i, 2)[1] : undefined }
  const pages = flag('--pages')?.split(',').map((p) => (p === 'index' ? 'index.html' : `${p}/index.html`))
  const show = Number(flag('--show') ?? 8)
  const dropNotes = args.includes('--drop-notes') && !!args.splice(args.indexOf('--drop-notes'), 1)
  const r = await compareFigures(args[0], args[1], { pages, dropNotes })
  let bad = 0, total = 0
  for (const x of r) {
    total += x.figures ?? 0
    if (x.missingPage) { bad++; console.log(`${x.page}: no such page on the built site`); continue }
    if (x.missing.length) { bad += x.missing.length; console.log(`${x.page}: ${x.missing.length} of ${x.figures} figures missing: ${x.missing.slice(0, show).join(', ')}${x.missing.length > show ? ', ...' : ''}`) }
  }
  console.log(`${r.length} pages, ${total} figures: ${bad ? `${bad} missing` : 'every one found'}`)
  process.exitCode = bad ? 1 : 0
}
