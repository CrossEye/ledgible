import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from '../src/node/build.js'
import { consoleConfig, openYear } from '../src/node/instance.js'
import { newInstance } from '../tools/new-instance.mjs'

test('a new instance builds, and its console records and publishes a step', async () => {
  const base = await mkdtemp(join(tmpdir(), 'ledgible-new-'))
  const dir = join(base, 'example')
  try {
    const r = await newInstance(dir, { name: 'Town of Example', year: '2027-28', parts: 'town:Town budget,schools:School budget', adopter: 'the Board of Finance' })
    assert.equal(r.pages, 4)
    const home = await readFile(join(dir, 'dist', 'index.html'), 'utf8')
    assert.match(home, /<title>The 2027–28 budget \| 2027–28 Budget \| Town of Example<\/title>/)
    assert.match(home, /has not been proposed yet/)
    const cfg = await consoleConfig(dir)
    assert.deepEqual(Object.keys(cfg.types), ['version', 'amount', 'referendum', 'meeting', 'upcoming', 'table', 'document'])
    const year = await openYear(dir, join(dir, 'data'), cfg)
    const rec = await year.record({ type: 'amount', answers: { date: '2027-03-01', part: 'town', amount: '5000000' }, by: '[Editor]' })
    assert.equal(rec.event.banner, 'On March 1, the Board of Finance set the Town budget at $5,000,000. Details will be published soon.')
    const p = await year.prepare({ by: '[Editor]' })
    const a = await year.approve({ updateId: p.update.id, by: '[Site administrator]' })
    assert.equal(a.published, true)
    await build(dir, { out: join(dir, 'dist'), today: '2027-03-02', published: true })
    assert.match(await readFile(join(dir, 'dist', 'index.html'), 'utf8'), /\$5,000,000/)
  } finally { await rm(base, { recursive: true, force: true }) }
})
