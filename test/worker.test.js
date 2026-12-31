import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { bundleWorker } from '../tools/worker.mjs'

const tiny = join(import.meta.dirname, 'fixtures', 'tiny')

test('an instance bundles into a Worker folder Wrangler can run', async () => {
  const out = await mkdtemp(join(tmpdir(), 'ledgible-worker-'))
  try {
    const r = await bundleWorker(tiny, { out, repo: 'body/site', yearDir: 'data', siteUrl: 'https://example.org/budget/', notice: 'Test version. Changes are saved to body/site.' })
    assert.equal(r.name, 'ledgible-tiny')
    const w = JSON.parse((await readFile(join(out, 'wrangler.jsonc'), 'utf8')).replace(/^\/\/.*\n/, ''))
    assert.deepEqual(w.vars, { REPO: 'body/site', BRANCH: 'main', YEAR_DIR: 'data', SITE_URL: 'https://example.org/budget/', APP_ID: '', INSTALLATION_ID: '', GOOGLE_CLIENT_ID: '', SIGN_IN: {} })
    assert.deepEqual(w.compatibility_flags, ['nodejs_compat'])
    const bundle = await import(pathToFileURL(join(out, 'bundle.js')).href)
    assert.ok(bundle.instanceFiles['site.json'])
    assert.ok(Object.keys(bundle.instanceFiles).some((f) => f.startsWith('content/')))
    assert.ok(!Object.keys(bundle.instanceFiles).some((f) => f.startsWith('data/')), 'the year comes from GitHub, not the bundle')
    assert.ok(Object.keys(bundle.frameworkFiles).some((f) => f.startsWith('templates/layouts/')))
    assert.ok(bundle.help && typeof bundle.help === 'object')
    const index = await readFile(join(out, 'assets', 'index.html'), 'utf8')
    assert.match(index, /Tiny Town/)
    assert.match(index, /<p class="practice wrap">Test version\. Changes are saved to body\/site\.<\/p>/)
    assert.ok((await stat(join(out, 'assets', 'help.html'))).isFile())
    await assert.rejects(stat(join(out, '.dev.vars')), 'no local secrets unless asked')
  } finally { await rm(out, { recursive: true, force: true }) }
})
