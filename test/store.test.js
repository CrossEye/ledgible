import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from '../src/node/build.js'
import { consoleConfig, openYear } from '../src/node/instance.js'
import { csvGrid } from '../src/node/read-grid.js'

const tiny = join(import.meta.dirname, 'fixtures', 'tiny')
const grid = csvGrid('Account,Name,Amount\n100-01,Paving,1300.00\n100-02,Plowing,500.00\n200-01,Books,340.00\n,Final Total,2140.00\n')

const withYear = async (fn) => {
  const dir = await mkdtemp(join(tmpdir(), 'ledgible-year-'))
  try {
    await cp(join(tiny, 'data'), dir, { recursive: true })
    await fn(dir, await openYear(tiny, dir, await consoleConfig(tiny)))
  } finally { await rm(dir, { recursive: true, force: true }) }
}

test('a step goes through a two-person approval before it is published', () => withYear(async (dir, year) => {
  const r = await year.record({ type: 'cap', answers: { date: '2027-05-10', amount: '1900' }, by: 'Aide', at: '2027-05-10T20:00:00Z' })
  assert.equal(r.event.for, 'Clerk')
  assert.equal(r.event.timeline.text, 'The Council set a cap of $1,900, $25 less.')
  assert.equal(r.event.banner, 'On May 10, the Council set a cap of $1,900.')
  assert.deepEqual((await year.record({ type: 'cap', answers: { date: '2027-05-10', amount: '1' }, by: 'Ann' })).problems, ['Ann may not record events.'])
  const p = await year.prepare({ by: 'Aide', at: '2027-05-11T09:00:00Z' })
  assert.equal(p.update.preparedFor, 'Clerk')
  assert.deepEqual((await year.approve({ updateId: p.update.id, by: 'Clerk', at: '2027-05-11T10:00:00Z' })).problems, ['Clerk is not an approver.'])
  const one = await year.approve({ updateId: p.update.id, by: 'Ann', at: '2027-05-11T10:00:00Z' })
  assert.equal(one.published, false)
  assert.equal((await year.events())[0].status, 'recorded')
  assert.deepEqual((await year.approve({ updateId: p.update.id, by: 'Ann' })).problems, ['Ann has already approved this update.'])
  const two = await year.approve({ updateId: p.update.id, by: 'Bob', at: '2027-05-11T11:00:00Z' })
  assert.equal(two.published, true)
  assert.equal(two.update.rule, 'Approved by any two of: a member.')
  assert.equal((await year.events())[0].status, 'published')
}))

test('a version from a spreadsheet, checked against the amount set', () => withYear(async (dir, year) => {
  await year.record({ type: 'cap', answers: { date: '2027-05-10', amount: '1900' }, by: 'Clerk' })
  const mapping = { header: 0, account: 0, description: 1, amount: 2 }
  const bad = await year.record({ type: 'version', answers: { date: '2027-05-20', kind: 'adopted', expected: '2000' }, by: 'Clerk', upload: { grid, mapping } })
  assert.match(bad.problems[0], /not the \$2,000\.00 you expected/)
  const ok = await year.record({ type: 'version', answers: { date: '2027-05-20', kind: 'adopted', explanation: 'Paving up.' }, by: 'Clerk', upload: { grid, mapping } })
  assert.deepEqual(ok.event.warnings, ['This adds up to $2,140, not the $1,900 set.'])
  // A published step holds "adopted", so this version waits under its own id.
  assert.match(ok.event.version.stage, /^adopted@/)
  const y = JSON.parse(await readFile(join(dir, 'year.json'), 'utf8'))
  assert.equal(y.stages.find((s) => s.id === ok.event.version.stage).short, 'Adopted, May 20')
  // The draft site has it; the published site does not, yet.
  const out = await mkdtemp(join(tmpdir(), 'ledgible-site-'))
  try {
    await build(tiny, { data: dir, out, today: '2027-06-01' })
    assert.match(await readFile(join(out, 'index.html'), 'utf8'), /\$2,140/)
    await build(tiny, { data: dir, out, today: '2027-06-01', published: true })
    assert.doesNotMatch(await readFile(join(out, 'index.html'), 'utf8'), /\$2,140/)
  } finally { await rm(out, { recursive: true, force: true }) }
}))

test('an uploaded table waits for approval, then takes the place of one with its id', () => withYear(async (dir, year) => {
  const { gridTable } = await import('../src/tables.js')
  const table = gridTable([['Department', '2027-28 [proposed]'], ['Roads', '1700'], ['Library', '300'], ['Total', '2100']], { id: 'by-department', title: 'Revised by department' })
  const r = await year.record({ type: 'tbl', answers: { date: '2027-05-20', set: 'book', documents: [{ title: 'Revision', url: 'https://tiny.example/rev.pdf' }] }, by: 'Clerk', upload: { table } })
  assert.deepEqual(r.event.warnings, ['total "Total" 2027-28 is 2100, but its rows add to 2000'])
  assert.deepEqual(r.event.table, { set: 'book', id: 'by-department' })
  const bad = await year.record({ type: 'tbl', answers: { date: '2027-05-20', set: 'book' }, by: 'Clerk', upload: { table: { ...table, id: 'Bad' } } })
  assert.deepEqual(bad.problems, ['table Bad: the id must be kebab-case'])
  const out = await mkdtemp(join(tmpdir(), 'ledgible-site-'))
  const title = async (published) => {
    await build(tiny, { data: dir, out, today: '2027-06-01', published })
    return (await readFile(join(out, 'changes', 'index.html'), 'utf8')).match(/<span class="t-title">([^<]*)<\/span>/)?.[1]
  }
  try {
    // The page names its own title for the table ("By department"); the
    // revised one has different rows.
    assert.equal(await title(false), 'By department')
    const csvOf = async () => (await readFile(join(out, (await readFile(join(out, 'changes', 'index.html'), 'utf8')).match(/href="\.\.\/(downloads\/tables\/[^"]+\.csv)"/)[1]), 'utf8'))
    await build(tiny, { data: dir, out, today: '2027-06-01' })
    assert.match(await csvOf(), /Roads,1700/)
    await build(tiny, { data: dir, out, today: '2027-06-01', published: true })
    assert.match(await csvOf(), /Roads,1500,1600/)
    const p = await year.prepare({ by: 'Clerk' })
    await year.approve({ updateId: p.update.id, by: 'Ann' })
    await year.approve({ updateId: p.update.id, by: 'Bob' })
    await build(tiny, { data: dir, out, today: '2027-06-01', published: true })
    assert.match(await csvOf(), /Roads,1700/)
  } finally { await rm(out, { recursive: true, force: true }) }
}))

test('an amount higher than the last one saves, with a warning for the approver', () => withYear(async (dir, year) => {
  const d = await year.draft('cap', { date: '2027-05-10', amount: '2000' })
  assert.deepEqual(d.problems, [])
  assert.equal(d.warnings.length, 1)
  const r = await year.record({ type: 'cap', answers: { date: '2027-05-10', amount: '2000' }, by: 'Clerk' })
  assert.equal(r.problems, undefined)
  assert.deepEqual(r.event.warnings, ['This is more than the previous amount ($1,925). Make sure it is the amount voted.'])
  assert.equal(r.event.timeline.text, 'The Council set a cap of $2,000, $75 more.')
}))
