import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, verify } from 'node:crypto'
import { appJwt, appToken, importKey } from '../src/github-app.js'

const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const pkcs1 = privateKey.export({ type: 'pkcs1', format: 'pem' })
const pkcs8 = privateKey.export({ type: 'pkcs8', format: 'pem' })

const parts = (jwt) => jwt.split('.').map((p, i) => (i < 2 ? JSON.parse(Buffer.from(p, 'base64url').toString()) : Buffer.from(p, 'base64url')))
const verifies = (jwt) => verify('sha256', Buffer.from(jwt.split('.').slice(0, 2).join('.')), publicKey, parts(jwt)[2])

test('a JWT signed with the key as GitHub gives it (PKCS#1), or as PKCS#8', async () => {
  for (const pem of [pkcs1, pkcs8]) {
    const jwt = await appJwt(6470344, await importKey(pem), Date.parse('2026-12-30T12:00:00Z'))
    const [head, claims] = parts(jwt)
    assert.deepEqual(head, { alg: 'RS256', typ: 'JWT' })
    assert.deepEqual(claims, { iat: 1798631940, exp: 1798632540, iss: '6470344' })
    assert.ok(verifies(jwt))
  }
})

test('an installation token, kept until shortly before it ends', async () => {
  let clock = Date.parse('2026-12-30T12:00:00Z')
  const asked = []
  const fetch = async (url, opts) => {
    asked.push({ url, jwt: opts.headers.authorization.slice(7) })
    return new Response(JSON.stringify({ token: `ghs_${asked.length}`, expires_at: new Date(clock + 3600_000).toISOString() }), { status: 201 })
  }
  const token = appToken({ appId: 1, installationId: 42, privateKey: pkcs1, fetch, now: () => clock })
  assert.deepEqual(await Promise.all([token(), token()]), ['ghs_1', 'ghs_1'], 'one renewal at a time')
  assert.equal(asked[0].url, 'https://api.github.com/app/installations/42/access_tokens')
  assert.ok(verifies(asked[0].jwt))
  clock += 50 * 60_000
  assert.equal(await token(), 'ghs_1')
  clock += 6 * 60_000
  assert.equal(await token(), 'ghs_2')
})

test('a refused token says why', async () => {
  const token = appToken({ appId: 1, installationId: 42, privateKey: pkcs8, fetch: async () => new Response('{"message":"Bad credentials"}', { status: 401 }) })
  await assert.rejects(token(), /401 .*Bad credentials/)
})

test('a missing or malformed key says so', async () => {
  await assert.rejects(importKey(''), /missing or empty/)
  await assert.rejects(importKey(undefined), /missing or empty/)
  await assert.rejects(importKey('not a key'), /not a PEM private key/)
})
