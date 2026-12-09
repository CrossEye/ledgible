import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planStatus, planYear, ruleDate } from '../src/calendar.js'
import { relevant, say, types, validate } from '../src/events.js'

const config = {
  format: 1,
  types: {
    vote: {
      use: 'referendum', label: 'Vote',
      ballots: { all: { option: 'Everything', phrase: 'the budget', voteLabel: 'Budget' } },
      banner: { passed: '{ballot} passed on {date}{tally}.', failed: '{ballot} failed on {date}{tally}.' },
      timeline: { passed: 'Passed.', failed: 'Failed.' },
    },
    news: {
      use: 'announcement', label: 'Coming up',
      whats: { vote: { option: 'A vote', name: 'Budget vote', details: true, referendum: true, happens: { type: 'vote' } } },
      other: 'Something else',
      ballots: { all: { option: 'Everything', listing: 'On the ballot: the budget.' } },
      polling: 'Polls and hours to come.', pollingPlace: 'Polls to come.',
    },
  },
}

test('wording comes from the instance, with values filled in', () => {
  const T = types(config)
  assert.equal(T.vote.banner({ date: '2027-05-04', ballot: 'all', passed: 'yes', yes: '1200', no: '800' }), 'the budget passed on May 4, 1,200 to 800.')
  assert.deepEqual(T.vote.timeline({ date: '2027-05-04', ballot: 'all', passed: 'no' }), { date: '2027-05-04', text: 'Failed.', voteLabel: 'Budget' })
  assert.deepEqual(T.news.listing({ what: 'vote', timing: 'on', when: '2027-05-04', ballot: 'all' }),
    { head: 'Tuesday, May 4.', text: 'Budget vote. On the ballot: the budget. Polls and hours to come.' })
  assert.equal(T.news.happens({ what: 'vote' }, { type: 'vote', answers: {} }), true)
  assert.throws(() => say('{x} and {y}', { x: 1 }), /no value for \{y\}/)
  assert.throws(() => types({ format: 1, types: { a: { use: 'nope' } } }), /unknown kind "nope"/)
})

test('answers are checked against the questions that apply', () => {
  const T = types(config)
  assert.deepEqual(validate(T.vote, { date: '2027-05-04', ballot: 'all', passed: 'yes', yes: '1' }), ['Give both the "yes" and "no" counts, or neither.'])
  assert.deepEqual(validate(T.vote, { date: 'May 4', ballot: 'all', passed: 'yes' }), ['Date of the referendum: not a date'])
  assert.deepEqual(relevant(T.news, { what: 'vote', timing: 'later', when: '2027-05-04', time: '7' }), { what: 'vote', timing: 'later' })
})

test('calendar rules', () => {
  assert.equal(ruleDate({ month: 2, day: 15 }, '2026-27'), '2026-02-15')
  assert.equal(ruleDate({ month: 6, day: 30, days: -85 }, '2026-27'), '2026-04-06')
  assert.equal(ruleDate({ month: 5, weekday: 'Monday', nth: 1, days: 1 }, '2026-27'), '2026-05-05')
  assert.equal(ruleDate({ month: 5, weekday: 'Monday', nth: 1, days: 1 }, '2027-28'), '2027-05-04')
  const cal = { format: 1, citation: { title: '§{section}', url: 'https://x.org/#{section}' }, items: [
    { key: 'vote', label: 'Vote', section: '9', announce: { what: 'vote', timing: 'on', when: { month: 5, weekday: 'Monday', nth: 1, days: 1 } }, record: { type: 'vote' } },
    { key: 'again', label: 'Again', ifFails: true, announce: { what: 'vote', timing: 'on', when: { after: 'vote', days: 21 } }, record: { type: 'vote', nth: 2 } },
  ] }
  const plan = planYear(cal, '2027-28')
  assert.equal(plan[1].announce.when, '2027-05-25')
  assert.deepEqual(plan[0].announce.documents, [{ title: '§9', url: 'https://x.org/#9' }])
  const status = planStatus(plan, [{ id: 'e1', type: 'vote', answers: { date: '2027-05-04' } }])
  assert.deepEqual(status.map((s) => s.done?.id ?? null), ['e1', null])
})
