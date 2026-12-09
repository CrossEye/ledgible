import { test } from 'node:test'
import assert from 'node:assert/strict'
import { approvalBlock, approversFor, describe, evaluate, isAbsent, may, ruleFor } from '../src/workflow.js'

// The plan's example: the superintendent approves; when the superintendent
// is away, any two of the principals and assistant principals. The business
// manager or the IT director prepares; the administrative assistant may
// record and prepare for the business manager, never approve.
const people = {
  people: [
    { name: 'Sam', roles: ['superintendent'] },
    { name: 'Bea', roles: ['business-manager'] },
    { name: 'Ivy', roles: ['it-director'] },
    { name: 'Pat', roles: ['principal'] },
    { name: 'Ann', roles: ['assistant-principal'] },
    { name: 'Al', roles: ['assistant'] },
  ],
  delegations: [{ by: 'Bea', to: 'Al', actions: ['record', 'prepare', 'approve'], start: '2027-01-04', end: '2027-01-15' }],
  absences: [{ who: 'Sam', start: '2027-01-10', end: '2027-01-12' }],
}
const workflow = {
  format: 1,
  roles: { superintendent: 'the Superintendent', principal: 'a principal', 'assistant-principal': 'an assistant principal', 'board-chair': 'the Board chair' },
  actions: { record: 'anyone', prepare: { roles: ['business-manager', 'it-director'] } },
  delegable: ['record', 'prepare'],
  approval: {
    default: { anyOf: [{ role: 'superintendent' }, { role: ['principal', 'assistant-principal'], count: 2, when: { absent: 'superintendent' } }] },
    vote: { role: 'board-chair' },
  },
}
const update = { status: 'awaiting', preparedBy: 'Bea', approvals: [] }
const rule = ruleFor(workflow)

test('who may act, in their own right or by delegation', () => {
  assert.deepEqual(may(workflow, people, 'Ivy', 'prepare', '2027-01-05'), { ok: true })
  assert.deepEqual(may(workflow, people, 'Al', 'prepare', '2027-01-05'), { ok: true, for: 'Bea' })
  assert.equal(may(workflow, people, 'Al', 'prepare', '2027-02-01').ok, false)
  assert.equal(may(workflow, people, 'Pat', 'prepare', '2027-01-05').reason, 'Pat may not prepare updates.')
  assert.equal(may(workflow, people, 'Zed', 'record', '2027-01-05').ok, false)
})

test('a delegation never extends to approval', () => {
  assert.equal(may(workflow, people, 'Al', 'approve', '2027-01-05').ok, false)
  assert.equal(approvalBlock(people, 'Al', update, rule, '2027-01-05'), 'Al is not an approver.')
})

test('the superintendent approves; when away, two of the principals', () => {
  assert.equal(evaluate(rule, [{ by: 'Sam' }], people, '2027-01-05').met, true)
  assert.equal(evaluate(rule, [{ by: 'Pat' }, { by: 'Ann' }], people, '2027-01-05').met, false)
  assert.equal(approvalBlock(people, 'Pat', update, rule, '2027-01-05'), 'Pat is not an approver.')
  assert.equal(isAbsent(people, 'superintendent', '2027-01-11'), true)
  assert.equal(evaluate(rule, [{ by: 'Pat' }], people, '2027-01-11').met, false)
  assert.equal(evaluate(rule, [{ by: 'Pat' }, { by: 'Pat' }], people, '2027-01-11').met, false)
  assert.equal(evaluate(rule, [{ by: 'Pat' }, { by: 'Ann' }], people, '2027-01-11').met, true)
  assert.deepEqual(approversFor(people, update, rule, '2027-01-11').map((a) => a.name), ['Sam', 'Pat', 'Ann'])
})

test('no one approves their own update, or approves twice', () => {
  const mine = { status: 'awaiting', preparedBy: 'Sam', approvals: [] }
  assert.match(approvalBlock(people, 'Sam', mine, rule, '2027-01-05'), /someone other than the person who prepared it/)
  const half = { ...update, approvals: [{ by: 'Pat' }] }
  assert.equal(approvalBlock(people, 'Pat', half, rule, '2027-01-11'), 'Pat has already approved this update.')
})

test('an update holding a vote needs the vote rule too', () => {
  const r = ruleFor(workflow, ['vote', 'budgetVersion'])
  assert.equal(evaluate(r, [{ by: 'Sam' }], people, '2027-01-05').met, false)
})

test('an emergency approval is flagged', () => {
  const aes = { anyOf: [{ role: 'approver' }, { role: 'emergency', flag: 'emergency' }] }
  const p = { people: [{ name: 'A', roles: ['approver'] }, { name: 'E', roles: ['emergency'] }] }
  assert.deepEqual(evaluate(aes, [{ by: 'A' }], p, '2027-01-01'), { met: true, flags: [] })
  assert.deepEqual(evaluate(aes, [{ by: 'E' }], p, '2027-01-01'), { met: true, flags: ['emergency'] })
})

test('rules in plain words', () => {
  assert.equal(describe(workflow, rule), 'Approved by the Superintendent, or, when the Superintendent is absent, by any two of: a principal or an assistant principal.')
})
