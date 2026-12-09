import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mergeVersions, showsFrom } from '../tools/merge-versions.mjs'
import { dated } from '../src/page.js'

test('a version shows from its morning, or the next if made after noon', () => {
  assert.equal(showsFrom('2026-05-13T08-05'), '2026-05-13')
  assert.equal(showsFrom('2026-05-05T21-35'), '2026-05-06')
})

test('merged versions give each date its own text back', () => {
  const versions = [
    { from: '2026-01-27', body: 'Title\n=====\n\nProposed: $34,176,011.\n\nSee [the votes][v].\n\n[v]: votes.html\n[d1]: https://x.org/a\n' },
    { from: '2026-04-07', body: 'Title\n=====\n\nAdopted: $33,661,483.\n\nSee [the votes][v].\n\nNew section.\n\n[v]: votes.html\n[d1]: https://x.org/b\n' },
    { from: '2026-06-17', body: 'Title\n=====\n\nFinal: $32,577,846.\n\nSee [the votes][v].\n\nNew section.\n\n[v]: votes.html\n' },
  ]
  const merged = mergeVersions(versions)
  const at = (d) => dated(merged, d).replace(/\n{2,}/g, '\n\n').trim()
  assert.match(at('2026-02-01'), /Proposed: \$34,176,011\.\n\nSee \[the votes\]\[v\]\./)
  assert.doesNotMatch(at('2026-02-01'), /New section|Adopted/)
  assert.match(at('2026-04-07'), /Adopted: \$33,661,483\.[\s\S]*New section\./)
  assert.match(at('2026-06-17'), /Final: \$32,577,846\./)
  assert.doesNotMatch(at('2026-06-17'), /Adopted/)
  assert.match(merged, /^\[v\]: votes\.html$/m)
})

test("a link key renumbered between versions keeps each version's target", () => {
  const versions = [
    { from: '2026-01-27', body: 'A [doc][d1].\n\n[d1]: https://x.org/a\n' },
    { from: '2026-04-07', body: 'A [doc][d1].\n\n[d1]: https://x.org/b\n' },
  ]
  const merged = mergeVersions(versions)
  assert.match(dated(merged, '2026-02-01'), /\[doc\]\(https:\/\/x\.org\/a\)/)
  assert.match(dated(merged, '2026-04-08'), /\[doc\]\(https:\/\/x\.org\/b\)/)
})
