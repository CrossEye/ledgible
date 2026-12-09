import { test } from 'node:test'
import assert from 'node:assert/strict'
import { apportion, millRate, resolveInput, taxOn, derivedText } from '../src/derived.js'

test("apportionment reproduces RHAM's final 2026-27 levy sheet", () => {
  const r = apportion({
    amounts: { operating: 32246809, capital: 331037 },
    enrollment: { Andover: 129, Hebron: 546, Marlborough: 345 },
    credits: { Andover: 258876.15, Hebron: 861119.47, Marlborough: 608617.16 },
  })
  const by = Object.fromEntries(r.rows.map((x) => [x.member, x]))
  assert.deepEqual([by.Andover.share, by.Hebron.share, by.Marlborough.share], [12.65, 53.53, 33.82])
  assert.deepEqual(by.Andover.levies, { operating: 4079221, capital: 41876 })
  assert.deepEqual(by.Hebron.levies, { operating: 17261717, capital: 177204 })
  assert.deepEqual(by.Marlborough.levies, { operating: 10905871, capital: 111957 })
  assert.deepEqual([by.Andover.gross, by.Hebron.gross, by.Marlborough.gross], [4121097, 17438921, 11017828])
  assert.deepEqual([by.Andover.net, by.Hebron.net, by.Marlborough.net], [3862221, 16577802, 10409211])
  assert.equal(r.total.net, 30849234)
  assert.deepEqual(r.checks, [])
})

test('the mill rate, with and without a motor vehicle cap', () => {
  const base = { expenditures: 12000000, revenue: 2000000, grandList: 316000000, collection: 0.99 }
  assert.equal(millRate(base).mill, 31.97)
  assert.equal(millRate(base).capped, false)
  const capped = millRate({ ...base, motorVehicles: { grandList: 30000000, cap: 29 } })
  assert.equal(capped.mill, 32.28)
  assert.equal(capped.uncapped, 31.97)
  assert.equal(millRate({ ...base, motorVehicles: { grandList: 30000000, cap: 32.46 } }).capped, false)
  assert.equal(taxOn(210000, 31.58), 6631.8)
})

test('inputs come from totals, facts and tables, and a missing one is named', () => {
  const c = {
    y: { at: '2027-06-01', facts: { grandList: 316000000, late: { value: 5, date: '2027-07-01' } },
      tables: { levy: [{ id: 'enrollment', columns: [{ key: 'label' }, { key: 'n' }], rows: [{ label: 'A', n: 1 }, { label: 'B', n: 3 }, { label: 'Total', type: 'total', n: 4 }] }] } },
    base: { components: {} }, stage: {}, pick: () => null, latest: () => ({ id: 'x' }), totalOf: () => 123456789, componentsAt: () => ({ capital: 5000 }),
    plugins: { derived: { levy: { use: 'apportion', inputs: { amounts: { capital: 'total:latest@capital' }, enrollment: 'table:levy#enrollment/*/n' } } } },
  }
  assert.equal(resolveInput(c, 'total:latest', 't'), 1234567.89)
  assert.equal(resolveInput(c, 'fact:grandList', 't'), 316000000)
  assert.deepEqual(resolveInput(c, 'table:levy#enrollment/*/n', 't'), { A: 1, B: 3 })
  assert.equal(resolveInput(c, 'table:levy#enrollment/B/n', 't'), 3)
  assert.throws(() => resolveInput(c, 'fact:late', 'millRate.revenue'), /derived millRate.revenue: fact:late is not known yet on 2027-06-01/)
  assert.throws(() => resolveInput(c, 'fact:nope', 'millRate.revenue'), /fact:nope is not a fact of the year/)
  // A fact that changed over the year: the latest known that morning.
  c.y.facts.revenue = [{ value: 2, date: '2027-05-06' }, { value: 1, date: '2027-04-08' }, { value: 3, date: '2027-06-01' }]
  assert.equal(resolveInput(c, 'fact:revenue', 't'), 2)
  c.y.facts.early = [{ value: 1, date: '2027-06-01' }]
  assert.throws(() => resolveInput(c, 'fact:early', 't'), /is not known yet/)
  assert.equal(derivedText(c, 'levy'), '$51')
  assert.equal(derivedText(c, 'levy.checks.0'), 'The capital levies add to $51, not $50.')
  assert.equal(derivedText(c, 'levy.rows.1.share'), '75.00%')
})

test("the mill rate reproduces Andover's May 27, 2026 calculation", () => {
  // Taxation/Mil Rate Calculation, page 21 of the town's May 27 budget.
  const fy27 = millRate({ expenditures: 13338412, revenue: 2892777, fundBalance: 100000, abatements: 45000, offsets: 258876, grandList: 319777200 })
  assert.deepEqual([fy27.levy, fy27.mill], [10131759, 31.68])
  const fy26 = millRate({ expenditures: 12899425, revenue: 2750980, fundBalance: 190000, abatements: 45000, grandList: 316639600 })
  assert.deepEqual([fy26.levy, fy26.mill], [10003445, 31.59])
  // With the motor vehicle cap of 32.46 mills, 31.68 is under it.
  assert.equal(millRate({ expenditures: 13338412, revenue: 2892777, fundBalance: 100000, abatements: 45000, offsets: 258876, grandList: 319777200, motorVehicles: { grandList: 30000000, cap: 32.46 } }).capped, false)
})

test('the mill rate worksheet shows only the lines it has', async () => {
  const { derivedDirective } = await import('../src/derived.js')
  const c = {
    y: { at: '2026-06-03', facts: { gl: 319777200, mv: 36077800 } },
    base: { components: {} }, stage: {}, pick: () => null, latest: () => ({ id: 'x' }), totalOf: () => 1330622500, componentsAt: () => ({}),
    components: [],
    plugins: { derived: { mill: { use: 'millRate', inputs: { expenditures: 'total:latest', revenue: 2892777, fundBalance: 100000, abatements: 45000, offsets: 258876, grandList: 'fact:gl', motorVehicles: { cap: 32.46, grandList: 'fact:mv' } } } } },
  }
  const html = derivedDirective(c, 'mill')
  assert.doesNotMatch(html, /NaN|Collection rate/)
  assert.match(html, /Mill rate<\/th><td class="num ">31\.58</)
})

test('a figure event sets a fact from its date', async () => {
  const { types } = await import('../src/events.js')
  const { factValue } = await import('../src/derived.js')
  const t = types({ format: 1, types: { mill: { use: 'figure', label: 'Mill rate', fact: 'millRate', banner: 'On {date}, the rate was set at {value}.', timeline: 'The Board{voted} the rate at {value} mills.', voted: ' voted {yes} to {no} to set', set: ' set' } } }).mill
  const a = { date: '2026-06-17', value: '31.58', yes: '6', no: '0' }
  assert.deepEqual(t.check(a), [])
  const tl = t.timeline(a)
  assert.equal(tl.text, 'The Board voted 6 to 0 to set the rate at 31.58 mills.')
  assert.deepEqual(tl.fact, { name: 'millRate', value: 31.58 })
  const y = (at) => ({ at, facts: { millRate: [{ value: 31.59, date: '2025-06-10' }] }, events: [{ timeline: tl }] })
  assert.equal(factValue(y('2026-06-17'), 'millRate'), 31.59)
  assert.equal(factValue(y('2026-06-18'), 'millRate'), 31.58)
})
