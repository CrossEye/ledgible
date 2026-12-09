#!/usr/bin/env node
// Compare a built site with a reference build, page for page, allowing for
// the move to clean folder URLs.
//
//   node tools/compare-sites.mjs <reference> <built> [--show 3] [--known file]
//
// A reference page `a/b.html` is the built page `a/b/index.html`
// (`index.html` stays where it is). In both, every relative link (href,
// src) is resolved against its own page to a site path, and `x.html`,
// `x/index.html` and `x/` all count as `x/`. Whitespace runs count as one
// space and whitespace between tags is ignored. Other files must match byte
// for byte. Files only in the built site are listed but are not failures
// unless --strict.
//
// --known names a JSON file of differences understood and accepted, each a
// text in the reference and what the built site has instead, with why:
//   { "replace": [{ "ref": "...", "built": "...", "why": "..." }] }
// They are applied to the reference's normalized pages before comparing.
// Attributes that only make a page more accessible and change nothing it
// shows (the keyboard focus on a table's scrolling wrapper) are left out
// of both sides. Exits 1 on any difference.

import { readdir, readFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { isMain } from '../src/node/main.js'

const walk = async (dir) => (await readdir(dir, { recursive: true, withFileTypes: true }))
  .filter((d) => d.isFile())
  .map((d) => relative(dir, join(d.parentPath ?? d.path, d.name)).split(sep).join('/'))

// The built path of a reference file.
export const cleanPath = (p) => (/(^|\/)index\.html$/.test(p) || !p.endsWith('.html') ? p : p.replace(/\.html$/, '/index.html'))

// A site path for a link, or the link itself when it leaves the site.
export const sitePath = (href, page) => {
  if (/^([a-z][a-z0-9+.-]*:|\/\/|#|$)/i.test(href)) return href
  const u = new URL(href, `http://site/${page}`)
  const path = u.pathname.replace(/\/index\.html$/, '/').replace(/\.html$/, '/')
  return `@${decodeURI(path)}${u.search}${u.hash}`
}

export const normalize = (html, page) => html
  .replace(/(<div class="table-wrap") tabindex="0" role="region" aria-label="[^"]*"/g, '$1')
  .replace(/\b(href|src)="([^"]*)"/g, (_, attr, v) => `${attr}="${sitePath(v.replace(/&amp;/g, '&'), page)}"`)
  .replace(/\s+/g, ' ')
  .replace(/>\s+</g, '><')
  .replace(/>\s+/g, '>')
  .replace(/\s+</g, '<')
  .trim()

// The first places two normalized pages differ, as short excerpts.
const differences = (a, b, show) => {
  const ta = a.split(/(?=<)/), tb = b.split(/(?=<)/)
  const out = []
  let i = 0, j = 0
  while (i < ta.length || j < tb.length) {
    if (ta[i] === tb[j]) { i++; j++; continue }
    // Resynchronize on the next token both share.
    let found = null
    for (let d = 1; d < 60 && !found; d++) {
      for (let k = 0; k <= d && !found; k++) {
        if (ta[i + k] !== undefined && ta[i + k] === tb[j + d - k]) found = [k, d - k]
      }
    }
    const [di, dj] = found ?? [ta.length - i, tb.length - j]
    out.push({ ref: ta.slice(i, i + di).join('').slice(0, 300), built: tb.slice(j, j + dj).join('').slice(0, 300) })
    if (out.length >= show) break
    i += di; j += dj
  }
  return out
}

export const compareSites = async (refDir, builtDir, { show = 3, known = [] } = {}) => {
  const ref = await walk(refDir)
  const built = new Set(await walk(builtDir))
  const report = { pages: 0, files: 0, missing: [], differ: [], extra: [] }
  const expected = new Set()
  for (const f of ref) {
    const target = cleanPath(f)
    expected.add(target)
    if (!built.has(target)) { report.missing.push(`${f} -> ${target}`); continue }
    const [a, b] = await Promise.all([readFile(join(refDir, f)), readFile(join(builtDir, target))])
    if (f.endsWith('.html')) {
      report.pages++
      const na = known.reduce((t, k) => t.split(k.ref).join(k.built), normalize(a.toString('utf8'), f)), nb = normalize(b.toString('utf8'), target)
      if (na !== nb) report.differ.push({ file: target, at: differences(na, nb, show) })
    } else {
      report.files++
      if (!a.equals(b)) report.differ.push({ file: target, at: [{ ref: `${a.length} bytes`, built: `${b.length} bytes` }] })
    }
  }
  report.extra = [...built].filter((f) => !expected.has(f)).sort()
  return report
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args.splice(i, 2)[1] : undefined }
  const strict = args.includes('--strict') && args.splice(args.indexOf('--strict'), 1)
  const show = Number(flag('--show') ?? 3)
  const knownFile = flag('--known')
  const known = knownFile ? JSON.parse(await readFile(knownFile, 'utf8')).replace : []
  const [refDir, builtDir] = args
  if (!refDir || !builtDir) { console.error('usage: compare-sites.mjs <reference> <built> [--show N] [--strict]'); process.exit(2) }
  const r = await compareSites(refDir, builtDir, { show, known })
  if (known.length) console.log(`${known.length} known differences applied (${knownFile})`)
  for (const m of r.missing) console.log(`missing  ${m}`)
  for (const d of r.differ) {
    console.log(`differs  ${d.file}`)
    for (const x of d.at) console.log(`    ref:   ${x.ref}\n    built: ${x.built}`)
  }
  if (r.extra.length) console.log(`only in the built site (${r.extra.length}): ${r.extra.slice(0, 10).join(', ')}${r.extra.length > 10 ? ', ...' : ''}`)
  const bad = r.missing.length + r.differ.length + (strict ? r.extra.length : 0)
  console.log(`${r.pages} pages and ${r.files} other files compared: ${bad ? `${r.missing.length} missing, ${r.differ.length} different` : 'all match'}`)
  process.exit(bad ? 1 : 0)
}
