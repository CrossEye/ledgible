import { test } from 'node:test'
import assert from 'node:assert/strict'
import * as ledgible from '../src/index.js'

test('the engine loads without the file system', () => {
  assert.match(ledgible.version, /^\d+\.\d+\.\d+$/)
  assert.equal(typeof ledgible.buildVariant, 'function')
  assert.equal(typeof ledgible.renderBody, 'function')
})
