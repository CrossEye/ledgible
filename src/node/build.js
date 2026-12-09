#!/usr/bin/env node
// Build an instance's site: every variant, each in its folder (the main one
// at the root), with the framework's assets and then the instance's copied
// into each.
//
//   node <ledgible>/src/node/build.js [instance] [--out dist] [--data data]
//        [--today YYYY-MM-DD] [--published]
//
// The instance defaults to the current folder, --out to <instance>/dist.
// --today fixes the date the current site is built as of (it decides what
// is still upcoming); it defaults to today.

import { cp, mkdir, rm, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { isMain } from './main.js'
import { buildVariant } from '../site.js'
import { FRAMEWORK, loadInstance, loadPages } from './load.js'
import { brokenLinks } from './links.js'
import { workbook } from './xlsx.js'

export const build = async (instance, { out, data, today, published = false } = {}) => {
  const inst = await loadInstance(instance, { data })
  const target = out ?? join(instance, 'dist')
  await rm(target, { recursive: true, force: true })
  const results = []
  for (const [variant, vc] of Object.entries(inst.cats.variants)) {
    const dir = join(target, vc.path ?? '/')
    const pages = await loadPages(instance, inst.year.pages ?? 'pages', variant)
    const r = buildVariant({ ...inst, variant, pages, published, today })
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
  const opts = { out: flag('--out'), data: flag('--data'), today: flag('--today'), published }
  const instance = resolve(args[0] ?? '.')
  for (const r of await build(instance, { ...opts, out: opts.out && resolve(opts.out), data: opts.data && resolve(opts.data) })) {
    console.log(`built ${r.pages} pages in ${r.views} views${r.variant === 'main' ? '' : ` (${r.variant})`}`)
  }
}
