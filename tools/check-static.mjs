#!/usr/bin/env node
// Check a built site as a browser sees it: every link, image, stylesheet
// and script on every page must load; every page must pass axe (WCAG 2.1
// AA and best practice); and no page may scroll sideways at 320 px wide.
// From RHAM's demo (src/check-static.js). The site is served from a local
// server for the run.
//
//   node tools/check-static.mjs <built site> [--current] [--limit N] [--progress]
//
// --current checks only the current site (not the dated snapshots).
// Exits 1 on any problem.

import { readdir, readFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import { extname, join, normalize, relative, resolve, sep } from 'node:path'
import AxeBuilder from '@axe-core/playwright'
import { chromium } from 'playwright'
import { isMain } from '../src/node/main.js'

const MIME = { '.html': 'text/html; charset=utf-8', '.css': 'text/css', '.js': 'text/javascript', '.png': 'image/png', '.ico': 'image/x-icon', '.svg': 'image/svg+xml', '.csv': 'text/csv', '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', '.pdf': 'application/pdf' }

const serve = (root) => new Promise((ok) => {
  const server = createServer(async (req, res) => {
    let file = normalize(join(root, decodeURIComponent(new URL(req.url, 'http://x').pathname)))
    if (!file.startsWith(root)) return res.writeHead(404).end()
    if (!extname(file)) file = join(file, 'index.html')
    try {
      const body = await readFile(file)
      res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream' }).end(body)
    } catch { res.writeHead(404).end() }
  })
  server.listen(0, '127.0.0.1', () => ok(server))
})

export const checkStatic = async (dir, { current = false, limit = Infinity, log = () => {} } = {}) => {
  const root = resolve(dir)
  const pages = (await readdir(root, { recursive: true, withFileTypes: true }))
    .filter((d) => d.isFile() && d.name === 'index.html')
    .map((d) => relative(root, join(d.parentPath ?? d.path)).split(sep).join('/'))
    .map((p) => (p ? `${p}/` : ''))
    .filter((p) => !current || !/^\d{4}-\d{2}-\d{2}\//.test(p) && !/\/\d{4}-\d{2}-\d{2}\//.test(p))
    .sort()
    .slice(0, limit)
  const server = await serve(root)
  const base = `http://127.0.0.1:${server.address().port}/`
  const browser = await chromium.launch()
  const tab = await (await browser.newContext({ viewport: { width: 1280, height: 900 } })).newPage()
  const checked = new Map()
  const problems = []
  try {
    for (const path of pages) {
      await tab.goto(new URL(path, base).href)
      const targets = await tab.$$eval('a[href], img[src], link[rel=stylesheet], link[rel=icon], script[src]', (els) => els.map((e) => e.href || e.src))
      for (const t of targets) {
        const target = new URL(t)
        if (target.origin !== new URL(base).origin) continue
        target.hash = ''
        if (!checked.has(target.href)) checked.set(target.href, (await fetch(target.href)).status)
        if (checked.get(target.href) !== 200) problems.push(`${path || '/'}: ${target.pathname} (${checked.get(target.href)})`)
      }
      const { violations } = await new AxeBuilder({ page: tab }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice']).analyze()
      for (const v of violations) problems.push(`${path || '/'}: [${v.impact}] ${v.id}: ${v.help} (${v.nodes.slice(0, 2).map((n) => n.target.join(' ')).join(', ')})`)
      await tab.setViewportSize({ width: 320, height: 640 })
      const wide = await tab.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
      if (wide > 1) problems.push(`${path || '/'}: scrolls sideways at 320 px (${wide}px)`)
      await tab.setViewportSize({ width: 1280, height: 900 })
      log(`${path || '/'}`)
    }
  } finally {
    await browser.close()
    server.close()
  }
  return { pages: pages.length, links: checked.size, problems }
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args.splice(i, 2)[1] : undefined }
  const limit = Number(flag('--limit') ?? Infinity)
  const current = args.includes('--current') && !!args.splice(args.indexOf('--current'), 1)
  // --progress: one line per page checked, on stderr.
  const progress = args.includes('--progress') && !!args.splice(args.indexOf('--progress'), 1)
  const r = await checkStatic(args[0], { current, limit, log: progress ? (p) => process.stderr.write(`checked ${p}
`) : () => {} })
  console.log(`${r.pages} pages, ${r.links} distinct links and files; ${r.problems.length ? `${r.problems.length} problems:` : 'no problems'}`)
  // The same problem on many pages is listed once, with where.
  const kinds = new Map()
  for (const p of r.problems) {
    const kind = p.replace(/^[^:]+: /, '')
    kinds.set(kind, [...(kinds.get(kind) ?? []), p.split(':')[0]])
  }
  for (const [kind, where] of kinds) console.log(`  ${kind}\n    on ${where.length} page(s): ${where.slice(0, 4).join(', ')}${where.length > 4 ? ', ...' : ''}`)
  process.exitCode = r.problems.length ? 1 : 0
}
