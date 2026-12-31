// Build one variant of the site as a list of files: { path, text }, paths
// relative to the variant's folder. Pure: no file system, so the same render
// can run in a browser (console previews). src/node/build.js does the I/O.
//
// The current site is at the variant's root, and each snapshot in a folder
// named by its date, built from the year as known that morning. Every page
// is a folder with an index.html (`process/index.html`), except the home
// page (`index.html`).
//
// A page is laid out by a layout template (its front matter's `layout`, or
// "default"), with these values:
//   site.*       the instance's site.json
//   year.title   the year's title; year.label  "2026–27"
//   page.title   page.nav  page.slug
//   content      the page, as HTML
//   nav          the site's pages as <li> links, the current one marked
//   bars         notes above the header: the variant's banner and, in a
//                snapshot, the snapshot note (snippets variant-bar and
//                snapshot-bar)
//   notice       a banner posted from the console (snippet notice)
//   home         the current view's home page
//   root         the variant's root folder (assets live there)
//   today        this page on the current site (from a snapshot)
//   main         this page on the main variant (from another variant)
//   snap.date    snap.note    in a snapshot
//   band         the "you are here" band (band.js), if site.json has one

import { context } from './directives.js'
import { esc, longDate, yearLabel } from './format.js'
import { tableCsv } from './tables.js'
import { bandHtml } from './band.js'
import { registries, renderBody } from './page.js'
import { fill, html, relink } from './template.js'
import { csvExport, NOW, publishedOnly, settle, viewYear, withoutReplaced, withUploads } from './year.js'
import { variantDepth } from './categories.js'

export const pagePath = (slug) => (slug === 'index' ? '' : `${slug}/`)
export const pageFile = (slug) => `${pagePath(slug)}index.html`

// pages: [{ slug, meta, body }], already chosen for the variant.
export const sortPages = (pages) => pages
  .map((p) => ({ ...p, title: p.meta.title ?? p.slug, nav: p.meta.nav ?? p.meta.title ?? p.slug, order: Number(p.meta.order ?? 99), path: pagePath(p.slug) }))
  .sort((a, b) => a.order - b.order)

export const buildVariant = ({ site, year, cats, variant = 'main', pages, templates, published = false, today, plugins = {}, extra = {}, banner = null, components, frozen = null }) => {
  const vc = cats.variants[variant]
  if (!vc) throw new Error(`no categories variant "${variant}"`)
  const depth = variantDepth(vc)
  const reg = registries(extra)
  const some = published ? publishedOnly(year) : settle(year)
  const all = withUploads(withoutReplaced(some))
  // Snapshots. A draft (a replay, a demo, a preview) renders every one the
  // year lists. A published site keeps them in an archive (build.js
  // --archive): frozen is the set of dates already archived and never to be
  // rendered again; the rest are rendered this once, and every one is
  // listed. A published build with no archive renders and lists none.
  const listed = published && !frozen ? [] : all.snapshots ?? []
  const snapshots = listed
  const rendered = published && frozen ? listed.filter((s) => !frozen.has(s.at)) : listed
  const sorted = sortPages(pages)
  const layouts = templates.layouts ?? {}
  const snippets = templates.snippets ?? {}
  const files = []
  // Table downloads, once each (their names carry a hash of their content):
  // CSV here; workbooks for the caller to write (node/xlsx.js).
  const downloads = []
  const setBooks = []
  const views = [{ at: NOW, dir: '' }, ...rendered.map((snap) => ({ at: snap.at, dir: `${snap.at}/`, snap }))]
  for (const { at, dir, snap } of views) {
    const y = viewYear(all, at)
    // A page with "from: D" (or "until: D") in its front matter exists only
    // from that morning (or before it): not in earlier views, nor their nav.
    const present = sorted.filter((p) => (!p.meta.from || at >= p.meta.from) && (!p.meta.until || at < p.meta.until))
    const ctx = context(y, { site, snapshots, today, cats, variant, plugins, downloads, ...(components ? { components } : {}) })
    for (const page of present) {
      const up = page.path ? '../' : ''
      const root = up + (snap ? '../' : '')
      const here = (p) => up + p || './'
      const main = `${'../'.repeat((page.path ? 1 : 0) + (snap ? 1 : 0) + depth)}${snap ? `${snap.at}/` : ''}${page.path}` || './'
      const vars = {
        site,
        year: { title: y.title, label: yearLabel(y.year) },
        page: { title: page.title.replace(/\{\{year\}\}/g, yearLabel(y.year)), nav: page.nav, slug: page.slug },
        home: here(''),
        root: root || './',
        today: root + page.path || './',
        main,
        snap: snap ? { date: longDate(snap.at), note: snap.note ? ` ${snap.note}` : '' } : null,
        // The "you are here" band (band.js), for a layout that includes it.
        band: site.band ? html(bandHtml(site.band, at === NOW ? ctx.today : at, (slug) => here(present.find((p) => p.slug === slug)?.path ?? `${slug}/`), page.slug)) : '',
      }
      const content = relink(renderBody(page.body, ctx, at, reg), up)
      const nav = present.map((p) => `<li><a href="${here(p.path)}"${p.slug === page.slug ? ' aria-current="page"' : ''}>${esc(p.nav)}</a></li>`).join('')
      const bars = [
        // site.json "demo": a line saying the site is a demonstration.
        site.demo ? `<aside class="demo-banner" aria-label="About this site">${esc(site.demo)}</aside>` : '',
        vc.banner ? fill(snippets['variant-bar'], { ...vars, banner: html(vc.banner.replace(/\{\{main\}\}/g, main)) }, snippets) : '',
        snap ? fill(snippets['snapshot-bar'], vars, snippets) : '',
      ].filter(Boolean).join('\n')
      const notice = !snap && banner ? fill(snippets.notice, { ...vars, banner: { date: longDate(banner.date), text: banner.text } }, snippets) : ''
      const layout = layouts[page.meta.layout ?? 'default']
      if (!layout) throw new Error(`page ${page.slug}: no layout ${page.meta.layout ?? 'default'}`)
      files.push({ path: `${dir}${pageFile(page.slug)}`, text: fill(layout, { ...vars, content: html(content), nav: html(nav), bars: html(bars), notice: html(notice) }, snippets) })
    }
    files.push({ path: `${dir}budget-${y.year}.csv`, text: csvExport(y) })
    // Each table set as known on this date: downloads/<set>.xlsx here.
    for (const [set, list] of Object.entries(y.tables ?? {})) {
      if (list.length) setBooks.push({ path: `${dir}downloads/${set}.xlsx`, tables: list, title: site.tables?.sets?.[set]?.title ?? set })
    }
  }
  const seen = new Set()
  const workbooks = []
  for (const d of downloads) {
    if (d.csv && !seen.has(d.csv)) { seen.add(d.csv); files.push({ path: d.csv, text: tableCsv(d.tables[0]) }) }
    if (!seen.has(d.xlsx)) { seen.add(d.xlsx); workbooks.push({ path: d.xlsx, tables: d.tables, title: d.title }) }
  }
  workbooks.push(...setBooks)
  return { files, workbooks, pages: sorted.map((p) => p.slug), views: views.length }
}
