#!/usr/bin/env node
// Merge a page's dated versions into one page in the page language, with
// [[from]], [[until]] and [[between]] blocks where the text changed. For a
// site whose pages were kept as a version per moment (RHAM's demo).
//
//   node tools/merge-versions.mjs <folder of versions> [--out page.md]
//
// A version is a file named by its moment, YYYY-MM-DDTHH-MM.md, with front
// matter. It shows from the morning of its day if it was made before noon,
// else from the next morning (a snapshot is "the site on the morning of");
// of two versions showing from the same morning, the later is kept.
//
// The text is cut into blocks at blank lines. Blocks are aligned across
// versions (longest common subsequence, version by version), and each is
// shown over the dates of the versions that have it; runs of blocks shown
// over the same dates share one date block. Link reference definitions
// ([key]: url) are gathered at the end, the latest of each. The page itself
// starts at its first version: its front matter gets "from:", and the rest
// of the front matter comes from the last version.

import { readdir, readFile, writeFile } from 'node:fs/promises'
import { basename, join } from 'node:path'
import { frontMatter } from '../src/page.js'
import { isMain } from '../src/node/main.js'

const nextDay = (iso) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10) }

// The morning a version made at `moment` (YYYY-MM-DDTHH-MM) first shows.
export const showsFrom = (moment) => {
  const [date, time] = moment.split('T')
  return Number(time.slice(0, 2)) < 12 ? date : nextDay(date)
}

const REF = /^\s{0,3}\[[^\]]+\]:\s+\S/
export const blocksOf = (body) => {
  const refs = []
  const blocks = body.replace(/\r\n/g, '\n').split(/\n[ \t]*\n+/).map((b) => b.replace(/^\n+|\s+$/g, ''))
    .map((b) => {
      const lines = b.split('\n')
      refs.push(...lines.filter((l) => REF.test(l)))
      return lines.filter((l) => !REF.test(l)).join('\n')
    })
    .filter((b) => b.trim())
  return { blocks, refs }
}

// Align `next` (texts) with the merged list (items with .text): the longest
// common subsequence; unmatched new blocks go in at their place.
const lcs = (a, b) => {
  const m = a.length, n = b.length
  const t = Array.from({ length: m + 1 }, () => new Array(n + 1).fill(0))
  for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) t[i][j] = a[i] === b[j] ? t[i + 1][j + 1] + 1 : Math.max(t[i + 1][j], t[i][j + 1])
  const pairs = []
  let i = 0, j = 0
  while (i < m && j < n) {
    if (a[i] === b[j]) { pairs.push([i, j]); i++; j++ } else if (t[i + 1][j] >= t[i][j + 1]) i++; else j++
  }
  return pairs
}

// A reference key whose target differs between versions (numbered links
// renumbered as documents are added) is made an inline link in each version
// before merging, so each version keeps its own targets.
const refsOf = (body) => new Map(blocksOf(body).refs.map((r) => {
  const m = r.match(/^\s*\[([^\]]+)\]:\s+(\S+)(.*)$/)
  return [m[1].toLowerCase(), m[2]]
}))
const escape = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
export const inlineConflicts = (versions) => {
  const seen = new Map()
  const conflicts = new Set()
  for (const v of versions) for (const [k, url] of refsOf(v.body)) {
    if (seen.has(k) && seen.get(k) !== url) conflicts.add(k)
    seen.set(k, url)
  }
  if (!conflicts.size) return versions
  return versions.map((v) => {
    const refs = refsOf(v.body)
    let body = v.body
    for (const k of conflicts) {
      const url = refs.get(k)
      if (!url) continue
      const key = escape(k)
      body = body
        .replace(new RegExp(`^\\s{0,3}\\[${key}\\]:\\s+\\S+.*\\n?`, 'gim'), '')
        .replace(new RegExp(`\\]\\[${key}\\]`, 'gi'), `](${url})`)
        .replace(new RegExp(`\\[([^\\]]+)\\]\\[\\]`, 'g'), (m, t) => (t.toLowerCase() === k ? `[${t}](${url})` : m))
    }
    return { ...v, body }
  })
}

export const mergeVersions = (given) => {
  // versions: [{ from, meta, body }], in date order.
  const versions = inlineConflicts(given)
  let merged = []
  versions.forEach((v, k) => {
    const { blocks } = blocksOf(v.body)
    const pairs = lcs(merged.map((x) => x.text), blocks)
    const matchOf = new Map(pairs.map(([i, j]) => [j, i]))
    const out = []
    let i = 0
    for (let j = 0; j < blocks.length; j++) {
      if (matchOf.has(j)) {
        const mi = matchOf.get(j)
        while (i < mi) out.push(merged[i++])
        merged[i].in.add(k)
        out.push(merged[i++])
      } else out.push({ text: blocks[j], in: new Set([k]) })
    }
    while (i < merged.length) out.push(merged[i++])
    merged = out
  })
  // Each block over the runs of versions that have it.
  const n = versions.length
  const pieces = []
  for (const b of merged) {
    const ks = [...b.in].sort((x, y) => x - y)
    let start = ks[0]
    for (let x = 1; x <= ks.length; x++) {
      if (x === ks.length || ks[x] !== ks[x - 1] + 1) {
        const end = ks[x - 1]
        const from = start === 0 ? null : versions[start].from
        const until = end === n - 1 ? null : versions[end + 1].from
        pieces.push({ text: b.text, when: from && until ? `between ${from} ${until}` : from ? `from ${from}` : until ? `until ${until}` : null })
        if (x < ks.length) start = ks[x]
      }
    }
  }
  const refs = new Map()
  for (const v of versions) for (const r of blocksOf(v.body).refs) refs.set(r.match(/\[([^\]]+)\]/)[1].toLowerCase(), r.trim())
  const h2 = (t) => /^[^\n]+\n-{3,}\s*$/m.test(t.split('\n').slice(0, 2).join('\n'))
  const gap = (t) => (h2(t) ? '\n\n\n\n' : '\n\n')
  let out = ''
  for (let i = 0; i < pieces.length;) {
    const when = pieces[i].when
    const run = []
    while (i < pieces.length && pieces[i].when === when) run.push(pieces[i++].text)
    const text = run.map((t, x) => (x ? gap(t) : '') + t).join('')
    out += (out ? gap(run[0]) : '') + (when ? `[[${when}]]\n${text}\n[[end]]` : text)
  }
  const sorted = [...refs.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, r]) => r)
  return `${out}\n${sorted.length ? `\n${sorted.join('\n')}\n` : ''}`
}

// The front matter's simple "key: value" lines, in YAML-ish form.
const fm = (meta) => `---\n${Object.entries(meta).filter(([, v]) => String(v ?? '').trim()).map(([k, v]) => `${k}: ${/[:#"]/.test(v) ? JSON.stringify(v) : v}`).join('\n')}\n---\n\n`

export const mergeFolder = async (dir) => {
  const names = (await readdir(dir)).filter((f) => /^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}\.md$/.test(f)).sort()
  const byDay = new Map()
  for (const f of names) {
    const { meta, body } = frontMatter(await readFile(join(dir, f), 'utf8'))
    byDay.set(showsFrom(basename(f, '.md')), { moment: basename(f, '.md'), from: showsFrom(basename(f, '.md')), meta, body })
  }
  const versions = [...byDay.values()]
  const dropped = names.length - versions.length
  const last = versions.at(-1).meta
  const { label: _, ...keep } = last
  return { text: fm({ ...keep, from: versions[0].from }) + mergeVersions(versions), versions: versions.length, dropped }
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  const i = args.indexOf('--out')
  const out = i >= 0 ? args.splice(i, 2)[1] : null
  const r = await mergeFolder(args[0])
  if (out) await writeFile(out, r.text)
  else process.stdout.write(r.text)
  console.error(`${r.versions} versions merged${r.dropped ? ` (${r.dropped} replaced by a later one the same morning)` : ''}`)
}
