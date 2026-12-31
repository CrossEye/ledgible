#!/usr/bin/env node
// Build an instance's site: every variant, each in its folder (the main one
// at the root), with the framework's assets and then the instance's copied
// into each.
//
//   node <ledgible>/src/node/build.js [instance] [--out dist] [--data data]
//        [--today YYYY-MM-DD | --today-file file] [--published [--archive dir]]
//
// The instance defaults to the current folder, --out to <instance>/dist.
// --today fixes the date the current site is built as of (it decides what
// is still upcoming); it defaults to today. --today-file takes it from a
// JSON file's "today" when the file is there (a demo's clock,
// data/demo-today.json), else today.
//
// --archive (with --published) is the site as published so far, every file
// ever published (GitHub Actions keeps it on an "archive" branch). It is
// copied in first; a snapshot whose folder is in it and whose morning has
// come is frozen, never rendered again; any other snapshot the year lists
// is rendered. Afterwards the output is the next archive.

import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { isMain } from './main.js'
import { buildVariant } from '../site.js'
import { FRAMEWORK, loadInstance, loadPages } from './load.js'
import { brokenLinks } from './links.js'
import { workbook } from './xlsx.js'

// The snapshot folders in an archive's variant folder whose morning has come.
const frozenIn = async (dir, today) => new Set((await readdir(dir, { withFileTypes: true }).catch(() => []))
  .filter((e) => e.isDirectory() && /^\d{4}-\d{2}-\d{2}$/.test(e.name) && e.name <= today).map((e) => e.name))

export const build = async (instance, { out, data, today, published = false, archive } = {}) => {
  if (archive && !published) throw new Error('--archive is for a published build')
  const inst = await loadInstance(instance, { data })
  const target = out ?? join(instance, 'dist')
  const day = today ?? new Date().toISOString().slice(0, 10)
  await rm(target, { recursive: true, force: true })
  if (archive) await cp(archive, target, { recursive: true, filter: (src) => !/[\\/]\.git([\\/]|$)/.test(src) }).catch((e) => { if (e.code !== 'ENOENT') throw e })
  const results = []
  for (const [variant, vc] of Object.entries(inst.cats.variants)) {
    const dir = join(target, vc.path ?? '/')
    const pages = await loadPages(instance, inst.year.pages ?? 'pages', variant)
    const frozen = archive ? await frozenIn(join(archive, vc.path ?? '/'), day) : null
    const r = buildVariant({ ...inst, variant, pages, published, today, frozen })
    await mkdir(dir, { recursive: true })
    await cp(join(FRAMEWORK, 'assets'), dir, { recursive: true })
    await cp(join(instance, 'assets'), dir, { recursive: true }).catch((e) => { if (e.code !== 'ENOENT') throw e })
    // Files uploaded to the year (files/), linked as files/<name>.
    await cp(join(data ?? join(instance, 'data'), 'files'), join(dir, 'files'), { recursive: true }).catch((e) => { if (e.code !== 'ENOENT') throw e })
    for (const f of r.files) {
      await mkdir(dirname(join(dir, f.path)), { recursive: true })
      await writeFile(join(dir, f.path), f.text)
    }
    for (const w of r.workbooks) {
      await mkdir(dirname(join(dir, w.path)), { recursive: true })
      await writeFile(join(dir, w.path), await workbook(w.tables, { creator: inst.site.name, note: inst.site.tables?.note }))
    }
    results.push({ variant, pages: r.pages.length, views: r.views, files: r.files.length })
  }
  // Every relative link must reach a file or a page; a link that misses
  // stops the build.
  const broken = await brokenLinks(target)
  if (broken.length) {
    const list = broken.slice(0, 20).map((b) => `  ${b.page}: ${b.href}`).join('\n')
    throw new Error(`${broken.length} broken link${broken.length > 1 ? 's' : ''}:\n${list}${broken.length > 20 ? '\n  ...' : ''}`)
  }
  return results
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args.splice(i, 2)[1] : undefined }
  const published = args.includes('--published') && !!args.splice(args.indexOf('--published'), 1)
  const todayFile = flag('--today-file')
  const fromFile = todayFile ? await readFile(resolve(todayFile), 'utf8').then((t) => JSON.parse(t).today, () => undefined) : undefined
  const opts = { out: flag('--out'), data: flag('--data'), today: flag('--today') ?? fromFile, archive: flag('--archive'), published }
  const instance = resolve(args[0] ?? '.')
  for (const r of await build(instance, { ...opts, out: opts.out && resolve(opts.out), data: opts.data && resolve(opts.data), archive: opts.archive && resolve(opts.archive) })) {
    console.log(`built ${r.pages} pages in ${r.views} views${r.variant === 'main' ? '' : ` (${r.variant})`}`)
  }
}
