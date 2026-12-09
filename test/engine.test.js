import { test } from 'node:test'
import assert from 'node:assert/strict'
import { barPath } from '../src/charts.js'
import { codeReader, resolve } from '../src/categories.js'
import { dollars, percent } from '../src/format.js'
import { conditional, dated, frontMatter, registries, renderBody } from '../src/page.js'
import { colorize } from '../src/tables.js'
import { cleanHref, fill, html, relink } from '../src/template.js'
import { accountTest, assemble, diff, parseCsv, viewYear } from '../src/year.js'

test('colorize tags cells by column and skips spanning rows', () => {
  const h = '<tr><th>a</th><td class="num">1</td><td>2</td></tr><tr class="group"><th colspan="3">g</th></tr>'
  assert.equal(colorize(h, [null, 'k-prior', 'k-change']),
    '<tr><th>a</th><td class="k-prior num">1</td><td class="k-change">2</td></tr><tr class="group"><th colspan="3">g</th></tr>')
})

test('money and percent formats', () => {
  assert.equal(dollars(483939000), '$4,839,390')
  assert.equal(dollars(-22426100), '−$224,261')
  assert.equal(percent(456365960, 483939000), '+6.0%')
})

test('bars are square at the baseline and rounded at the data end', () => {
  assert.equal(barPath(10, 0, 100), 'M10,0h96a4,4 0 0 1 4,4v12a4,4 0 0 1 -4,4h-96z')
  assert.equal(barPath(10, 0, 0), '')
})

test('dated blocks show text only in their date range', () => {
  const body = 'a\n[[from 2026-05-07]]\nB\n[[end]]\n[[until 2026-05-07]]\nC\n[[end]]\n[[between 2026-02-12 2026-06-17]]\nD\n[[end]]\nz'
  assert.equal(dated(body, '2026-01-27'), 'a\nC\nz')
  assert.equal(dated(body, '2026-05-07'), 'a\nB\nD\nz')
  assert.equal(dated(body, '9999-12-31'), 'a\nB\nz')
})

test('flag blocks follow their flag, and an unknown flag stops the build', () => {
  const body = '[[when x]]\nyes\n[[end]]\n[[unless x]]\nno\n[[end]]\n'
  assert.equal(conditional(body, { x: true }), 'yes\n')
  assert.equal(conditional(body, { x: false }), 'no\n')
  assert.throws(() => conditional('[[when y]]\n!\n[[end]]\n', { x: true }), /unknown flag y/)
})

test('front matter', () => {
  assert.deepEqual(frontMatter('---\ntitle: "A: b"\norder: 2\n---\nbody'), { meta: { title: 'A: b', order: '2' }, body: 'body' })
})

test('a ledger decides which rows are accounts', () => {
  const rows = parseCsv('account,description,x\n100-01,A,1.50\nTOTAL,Total,1.50\n"200-01","B, c",2\n')
  assert.deepEqual(rows[2], { account: '200-01', description: 'B, c', x: '2' })
  const y = assemble({ stages: [{ id: 's', file: 'f', column: 'x' }] }, { f: rows }, { account: '^\\d{3}-\\d{2}$' })
  assert.deepEqual(y.stages[0].amounts, { '100-01': 150, '200-01': 200 })
  assert.equal(accountTest()('TOTAL'), true)
  // Revenues numbered like expenditures, left out by pattern.
  const exp = accountTest({ account: '^\\d{3}-\\d{3}$', exclude: '^(000-\\d{3}|900-219)$' })
  assert.deepEqual(['000-101', '900-219', '901-595', '102-100', 'TOTAL'].map(exp), [false, false, true, true, false])
})

test('diff and viewYear', () => {
  assert.deepEqual(diff({ a: 1, b: 2 }, { a: 1, b: 3, c: 4 }), [{ account: 'b', from: 2, to: 3, change: 1 }, { account: 'c', from: 0, to: 4, change: 4 }])
  const y = { stages: [{ id: 'h', history: true, amounts: { a: 1 } }, { id: 'v', date: '2027-03-01', amounts: { a: 2, b: 1 } }], sources: { s: { date: '2027-03-01' } } }
  assert.deepEqual(viewYear(y, '2027-03-01').stages.map((s) => s.id), ['h'])
  assert.deepEqual(viewYear(y, '2027-03-02').accounts, ['a', 'b'])
})

test('code readers', () => {
  assert.deepEqual(codeReader({ o: { segment: 1 }, f: { start: 0, end: 3 } })('002-101-1000'), { o: '101', f: '002' })
  assert.deepEqual(codeReader({ pattern: '^(?<f>\\d+)-(?<o>\\d+)' })('7-8'), { f: '7', o: '8' })
})

test('an account in no category stops the build', () => {
  const cats = { format: 1, codes: { d: { segment: 0 } }, variants: { main: { categories: [{ id: 'a', name: 'A', match: [{ d: '1' }] }] } } }
  assert.equal(resolve(cats, 'main', ['1-x']).categories[0].accounts[0], '1-x')
  assert.throws(() => resolve(cats, 'main', ['2-x']), /2-x is in no category/)
})

test('templates escape values, insert html as it is, and include snippets', () => {
  const vars = { a: { b: 'x & y' }, h: html('<b>bold</b>') }
  assert.equal(fill('{{a.b}} {{h}} [[include s]]', vars, { s: '<i>{{a.b}}</i>' }), 'x &amp; y <b>bold</b> <i>x &amp; y</i>')
  assert.equal(fill('[{{nope?}}]', {}), '[]')
  assert.throws(() => fill('{{nope}}', {}), /no value for \{\{nope\}\}/)
  assert.throws(() => fill('[[include s]]', {}, { s: '[[include s]]' }), /includes itself/)
})

test('page links become clean relative URLs', () => {
  assert.equal(cleanHref('process.html'), 'process/')
  assert.equal(cleanHref('index.html#snapshots'), '#snapshots')
  assert.equal(cleanHref('2026-01-27/index.html'), '2026-01-27/')
  assert.equal(cleanHref('budget-2026-27.csv'), 'budget-2026-27.csv')
  const page = '<a href="process.html">p</a> <a href="https://x.org/a.html">x</a> <a href="#top">t</a> <img src="img/a.png"> <a href="index.html">h</a>'
  assert.equal(relink(page, '../'), '<a href="../process/">p</a> <a href="https://x.org/a.html">x</a> <a href="#top">t</a> <img src="../img/a.png"> <a href="../">h</a>')
  assert.equal(relink('<a href="index.html">h</a>', ''), '<a href="./">h</a>')
})

test('an instance can add directives; an unknown one stops the build', () => {
  const reg = registries({ directives: { hello: (ctx, who) => `<p>hello ${who}</p>` } })
  const ctx = {}
  assert.equal(renderBody('[[hello world]]\n', ctx, '9999-12-31', reg).trim(), '<p>hello world</p>')
  assert.throws(() => renderBody('[[nope]]\n', ctx, '9999-12-31', reg), /unknown directive nope/)
})

test('table checks: shape problems stop the build; sums are findings', async () => {
  const { validateTable, sumFindings, formatCell, hashOf } = await import('../src/tables.js')
  const { parseArgs } = await import('../src/page.js')
  const t = { id: 'x', title: 'X', columns: [{ key: 'label', title: 'L' }, { key: 'a', title: 'A', kind: 'actual' }],
    rows: [{ label: 'one', a: 1 }, { label: 'two', a: 2 }, { label: 'Total', type: 'total', a: 4 }] }
  assert.deepEqual(validateTable(t), [])
  assert.deepEqual(sumFindings(t).map((f) => f.text), ['table x: total "Total" a is 4, but its rows add to 3'])
  assert.deepEqual(sumFindings({ ...t, tolerance: 1 }), [])
  assert.deepEqual(validateTable({ ...t, id: 'Bad Id', columns: [...t.columns, { key: 'b', title: 'B', kind: 'money' }] }),
    ['table Bad Id: the id must be kebab-case', 'table Bad Id: column b has an unknown kind "money"'])
  assert.equal(formatCell(-1234.5, 'change'), '(1,234.5)')
  assert.equal(formatCell(4.28, 'percent'), '4.28%')
  assert.equal(hashOf({ a: 1 }), hashOf({ a: 1 }))
  assert.deepEqual(parseArgs('book#x title="Two words" cols=a,b'), ['book#x', { title: 'Two words', cols: 'a,b' }])
  assert.deepEqual(parseArgs('approved final'), ['approved', 'final'])
})

test('a growing table shows rows and columns from their dates', async () => {
  const { viewYear } = await import('../src/year.js')
  const t = { id: 'g', title: 'G', date: '2026-01-26', columns: [{ key: 'label', title: 'L' }, { key: 'jan', title: 'Jan', kind: 'proposed' }, { key: 'mar', title: 'Mar', kind: 'proposed', date: '2026-03-16' }],
    rows: [{ label: 'Proposed', jan: 1 }, { label: 'Revised', jan: 2, date: '2026-05-12' }] }
  const at = (d) => viewYear({ stages: [], tables: { s: [t] } }, d).tables.s[0]
  assert.equal(at('2026-01-26'), undefined)
  assert.deepEqual(at('2026-01-27').columns.map((c) => c.key), ['label', 'jan'])
  assert.deepEqual(at('2026-03-17').columns.map((c) => c.key), ['label', 'jan', 'mar'])
  assert.deepEqual(at('2026-05-13').rows.map((r) => r.label), ['Proposed', 'Revised'])
})

test('the band: steps once announced, done once past, you are here', async () => {
  const { bandSteps, bandHtml } = await import('../src/band.js')
  const band = { steps: [
    { date: '2026-01-26', announced: '2025-12-16', label: 'Proposed', page: 'at-a-glance' },
    { date: '2026-02-23', announced: '2026-02-19', label: 'Reductions', page: 'changes' },
    { date: '2026-04-06', announced: '2025-12-16', label: 'Adopted' },
  ] }
  assert.deepEqual(bandSteps(band, '2026-02-01').map((s) => `${s.label}:${s.state}`), ['Proposed:here', 'Adopted:ahead'])
  assert.deepEqual(bandSteps(band, '2026-02-24').map((s) => `${s.label}:${s.state}`), ['Proposed:done', 'Reductions:here', 'Adopted:ahead'])
  const h = bandHtml(band, '2026-02-24', (p) => `../${p}/`, 'changes')
  assert.match(h, /<li class="band-step here this-page" aria-current="step">.*<a href="\.\.\/changes\/">Reductions<\/a>/)
  assert.match(h, /Expected April 6/)
})
