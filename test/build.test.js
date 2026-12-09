import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from '../src/node/build.js'
import { brokenLinks } from '../src/node/links.js'
import { compareSites, normalize } from '../tools/compare-sites.mjs'

const tiny = join(import.meta.dirname, 'fixtures', 'tiny')

const built = async (opts = {}) => {
  const out = await mkdtemp(join(tmpdir(), 'ledgible-'))
  await build(tiny, { out, today: '2027-06-01', ...opts })
  return out
}
const page = (out, p) => readFile(join(out, p), 'utf8')

test('the fixture builds with clean URLs and the default templates', async () => {
  const out = await built()
  try {
    const home = await page(out, 'index.html')
    assert.match(home, /<title>The 2027–28 budget \| 2027–28 Budget \| Tiny Town<\/title>/)
    assert.match(home, /href="\.\/css\/ledgible\.css"/)
    assert.match(home, /<a href="changes\/">what changed<\/a>/)
    assert.match(home, /<a href="budget-2027-28\.csv">figures<\/a>/)
    assert.match(home, /\$1,925<\/strong>, 6\.9% more than 2026–27/)
    // An instance's own directive.
    assert.match(home, /<p class="motto">2027–28 Budget for Tiny Town<\/p>/)
    assert.match(home, /<a href="2027-03-02\/">/)
    const changes = await page(out, 'changes/index.html')
    assert.match(changes, /<a href="\.\.\/" aria-current|<a href="\.\.\/">Overview<\/a>/)
    assert.match(changes, /Accounts that changed: 2026–27 adopted to Adopted, May 4/)
    // The snapshot knows only the proposal, and links back to today's page.
    const snap = await page(out, '2027-03-02/changes/index.html')
    assert.match(snap, /2026–27 adopted to Proposed, Mar\. 1/)
    assert.match(snap, /<a href="\.\.\/\.\.\/changes\/">See this page today<\/a>/)
    assert.match(snap, /href="\.\.\/\.\.\/css\/ledgible\.css"/)
    assert.deepEqual(await brokenLinks(out), [])
  } finally { await rm(out, { recursive: true, force: true }) }
})

test('a broken link stops the build', async () => {
  const out = await built()
  try {
    await writeFile(join(out, 'changes', 'index.html'), '<a href="../nowhere/">x</a> <a href="../budget-2027-28.csv">ok</a>')
    assert.deepEqual(await brokenLinks(out), [{ page: 'changes/index.html', href: '../nowhere/' }])
  } finally { await rm(out, { recursive: true, force: true }) }
})

test('the compare maps old pages to clean URLs and ignores whitespace', async () => {
  assert.equal(normalize('<a href="../process.html#x">a</a>\n  <img src="img/b.png">', '2026-01-27/index.html'),
    normalize('<a href="../../process/#x">a</a><img  src="../img/b.png">', '2026-01-27/index.html'.replace('index.html', 'x/index.html')))
  const out = await built()
  try {
    const r = await compareSites(out, out)
    assert.equal(r.differ.length, 0)
  } finally { await rm(out, { recursive: true, force: true }) }
})

test('a transcribed table shows from its stage date, with its downloads', async () => {
  const out = await built()
  try {
    const page = await readFile(join(out, 'changes', 'index.html'), 'utf8')
    assert.match(page, /<span class="t-title">By department<\/span>/)
    assert.doesNotMatch(page, /2026-27<\/th>/)
    const csv = page.match(/href="\.\.\/(downloads\/tables\/book--by-department--[0-9a-f]{8}\.csv)"/)[1]
    assert.equal(await readFile(join(out, csv), 'utf8'), 'Department,2026-27,2027-28,% change\r\nRoads,1500,1600,6.67\r\nLibrary,300,325,8.33\r\nTotal,1800,1925,6.94\r\n')
    assert.match(page, /href="\.\.\/downloads\/book\.xlsx"/)
    assert.ok((await readFile(join(out, 'downloads', 'book.xlsx'))).length > 1000)
    const snap = await readFile(join(out, '2027-03-02', 'changes', 'index.html'), 'utf8')
    assert.doesNotMatch(snap, /By department/)
    assert.deepEqual(await brokenLinks(out), [])
  } finally { await rm(out, { recursive: true, force: true }) }
})

test('a derived figure on a page, once its inputs are known', async () => {
  const out = await built()
  try {
    const home = await readFile(join(out, 'index.html'), 'utf8')
    assert.match(home, /The mill rate is 19\.00\./)
    assert.match(home, /To be raised by taxes<\/th><td class="num ">\$1,900<\/td>/)
    assert.match(home, /Assessment of \$1,000<\/th><td class="num ">\$19<\/td>/)
    assert.doesNotMatch(await readFile(join(out, '2027-03-02', 'index.html'), 'utf8'), /mill rate/)
  } finally { await rm(out, { recursive: true, force: true }) }
})

test('the checks ledger: by status, public sources only, dated checks from their date', async () => {
  const out = await built()
  try {
    const page = await readFile(join(out, 'changes', 'index.html'), 'utf8')
    assert.match(page, /<h3>Checked and in agreement<\/h3>/)
    assert.match(page, /<p class="c-src">Adopted budget by department &middot; <a href="https:\/\/tiny.example\/adopted.pdf">Adopted budget<\/a><\/p>/)
    assert.match(page, /<h3>Open questions<\/h3>/)
    assert.doesNotMatch(await readFile(join(out, '2027-03-02', 'changes', 'index.html'), 'utf8'), /Checked and in agreement/)
  } finally { await rm(out, { recursive: true, force: true }) }
  const { checkLedger } = await import('../src/checks.js')
  assert.throws(() => checkLedger({ checks: [{ id: 'x', claim: 'c', outcome: 'o', status: 'reconciled', sources: ['private/mail/x.pdf'] }] }),
    /source "private\/mail\/x.pdf" is not a table, a source of the year, or a link/)
})
