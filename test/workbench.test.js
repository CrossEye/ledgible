import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { workbench } from '../tools/workbench.mjs'

const tiny = join(import.meta.dirname, 'fixtures', 'tiny')

for (const which of ['workflow', 'calendar', 'components']) {
  test(`the ${which} workbench carries its files and the rules it needs`, async () => {
    const html = await workbench(tiny, which)
    const config = JSON.parse(html.match(/<script type="application\/json" id="config">([\s\S]*?)<\/script>/)[1])
    assert.ok(Object.keys(config).length >= 1)
    if (which === 'workflow') {
      assert.equal(config['workflow.json'].approval.default.count, 2)
      assert.match(html, /const \{ [^}]*describe[^}]*\} = \(\(\) => \{/)
    }
    if (which === 'calendar') assert.match(html, /const \{ [^}]*planYear[^}]*\} = \(\(\) => \{/)
    assert.doesNotMatch(html, /%(TITLE|FILE|CONFIG|ENGINE|BENCH)%/)
  })
}
