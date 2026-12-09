import { test } from 'node:test'
import assert from 'node:assert/strict'
import { amountsAt, componentList, splitVersion, stepTotal, voteStatus } from '../src/components.js'
import { context, figure, statusText, DIRECTIVES } from '../src/directives.js'
import { types } from '../src/events.js'
import { NOW, viewYear } from '../src/year.js'

// RHAM's shape: operating and capital, voted separately.
const parts = componentList({ components: [
  { id: 'operating', name: 'Operating budget', short: 'Operating' },
  { id: 'capital', name: 'Capital (CIP)', short: 'Capital' },
] })

const year = {
  year: '2026-27',
  accounts: [],
  descriptions: {},
  stages: [{ id: 'fy26', short: '2025-26 adopted', period: '2025–26', label: '2025-26 adopted', history: true, baseline: true, total: 3262007200, components: { operating: 3205458500, capital: 56548700 } }],
  summarySteps: [
    { id: 'adopted', date: '2026-04-06', short: 'Adopted, Apr. 6', label: 'Board-adopted', components: { operating: 3316148300, capital: 50000000 } },
    { id: 'may12', date: '2026-05-12', short: 'May 12', label: 'Revised', components: { operating: 3250125100, capital: 33103700 } },
    { id: 'jun1', date: '2026-06-01', short: 'June 1', label: 'Revised', component: 'operating', total: 3224680900 },
  ],
  events: [],
}

test('components carry forward; a step changes only what it names', () => {
  const steps = [...year.stages, ...year.summarySteps]
  assert.deepEqual(amountsAt(steps, parts, year.summarySteps[2]), { operating: 3224680900, capital: 33103700 })
  assert.equal(stepTotal(steps, parts, year.summarySteps[2]), 3257784600)
  assert.equal(stepTotal(steps, [{ id: 'budget', name: 'B' }], { total: 5 }), 5)
  assert.throws(() => componentList({ components: [{ id: 'a', name: 'A' }, { id: 'a', name: 'B' }] }), /two components have the id "a"/)
})

const cats = { format: 1, codes: {}, variants: { main: { path: '/', categories: [] } } }
const ctxAt = (y) => context(viewYear(y, NOW), { cats, components: parts })

test('figures by component, and the parts table', () => {
  const c = ctxAt(year)
  assert.equal(figure(c, 'total', 'latest'), '$32,577,846')
  assert.equal(figure(c, 'total', 'latest@capital'), '$331,037')
  assert.equal(figure(c, 'change', 'latest@capital'), '$234,450')
  assert.equal(figure(c, 'compare', 'latest@operating'), '0.6% more than')
  assert.throws(() => figure(c, 'total', 'latest@nope'), /no component nope/)
  const html = DIRECTIVES.components(c)
  assert.match(html, /Operating budget<\/th><td class="[^"]*num[^"]*">\$32,054,585<\/td><td class="[^"]*num[^"]*">\$32,246,809<\/td>/)
  assert.match(html, /Total<\/th><td class="[^"]*">\$32,620,072<\/td><td class="[^"]*">\$32,577,846<\/td>/)
})

test('a referendum with several questions records each part', () => {
  const T = types({ format: 1, types: { vote: {
    use: 'referendum', label: 'Referendum',
    parts: { operating: { option: 'Operating budget', phrase: 'the operating budget' }, capital: { option: 'Capital (CIP)', phrase: 'the capital budget' } },
    banner: { parts: 'At the {date} referendum, {results}.' },
    timeline: { parts: 'At referendum, {results}.' },
  } } })
  const a = { date: '2026-05-26', passed_operating: 'no', yes_operating: '1573', no_operating: '1722', passed_capital: 'yes', yes_capital: '1689', no_capital: '1638' }
  assert.equal(T.vote.banner(a), 'At the May 26 referendum, the operating budget failed, 1,573 to 1,722, and the capital budget passed, 1,689 to 1,638.')
  const t = T.vote.timeline(a)
  assert.equal(t.text, 'At referendum, the operating budget failed and the capital budget passed.')
  assert.deepEqual(t.results, [{ component: 'operating', passed: false, yes: 1573, no: 1722 }, { component: 'capital', passed: true, yes: 1689, no: 1638 }])
  assert.deepEqual(T.vote.check({ ...a, yes_capital: '1600' }), ['Capital (CIP): it passed, but "yes" is not more than "no". Check the counts.'])
  assert.deepEqual(T.vote.check({ date: '2026-05-26', passed_operating: 'none', passed_capital: 'none' }), ['At least one question must have been on the ballot.'])

  const c = ctxAt({ ...year, events: [{ type: 'vote', answers: { date: '2026-05-26' }, timeline: t }] })
  assert.equal(statusText(c, 'capital'), 'passed on May 26, 2026')
  assert.equal(statusText(c, 'operating'), 'failed on May 26, 2026')
  assert.deepEqual(voteStatus(c.y).capital, { date: '2026-05-26', component: 'capital', passed: true, yes: 1689, no: 1638 })
  assert.match(DIRECTIVES.townsteps(c), /Operating budget: Yes 1,573, no 1,722\.<\/strong> <strong class="vote">Capital \(CIP\): Yes 1,689, no 1,638\./)
})

test('components may claim accounts of a full version', () => {
  // The town's shape: one report, with the school budget and the regional
  // levy as accounts of its own.
  const town = componentList({ components: [
    { id: 'town', name: 'Town budget' },
    { id: 'aes', name: 'AES', accounts: '^901-595$' },
    { id: 'rham', name: 'RHAM levy', accounts: '^901-527$' },
  ] })
  const v1 = { id: 'v1', date: '2026-04-01', amounts: { '102-100': 100, '901-595': 500, '901-527': 400, '109-120': 50 } }
  const v2 = { id: 'v2', date: '2026-05-27', amounts: { '102-100': 100, '901-595': 480, '109-120': 50 } }
  assert.deepEqual(splitVersion(town, v1), { town: 150, aes: 500, rham: 400 })
  // A claimed account missing from a version is zero there, not carried.
  assert.deepEqual(amountsAt([v1, v2], town, v2), { town: 150, aes: 480, rham: 0 })
  assert.equal(stepTotal([v1, v2], town, v1), 1050)
  // A total-only step for one part after a version changes only that part.
  const set = { id: 'bof', date: '2026-05-28', component: 'aes', total: 470 }
  assert.deepEqual(amountsAt([v1, set], town, set), { town: 150, aes: 470, rham: 400 })
})
