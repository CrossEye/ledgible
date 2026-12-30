import { test } from 'node:test'
import assert from 'node:assert/strict'
import { generateKeyPairSync, sign } from 'node:crypto'
import { cookieValue, googleKeys, personFor, readSession, signSession, verifyGoogle } from '../src/signin.js'

// A stand-in for Google: one key pair, its JWKS, and tokens signed with it.
const { privateKey, publicKey } = generateKeyPairSync('rsa', { modulusLength: 2048 })
const jwk = { ...publicKey.export({ format: 'jwk' }), kid: 'k1', alg: 'RS256', use: 'sig' }
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url')
const NOW = Date.parse('2026-12-30T12:00:00Z')
const T = NOW / 1000
const token = (claims, { kid = 'k1', key = privateKey } = {}) => {
  const head = `${b64({ alg: 'RS256', kid, typ: 'JWT' })}.${b64(claims)}`
  return `${head}.${sign('sha256', Buffer.from(head), key).toString('base64url')}`
}
const good = { iss: 'https://accounts.google.com', aud: 'client-1', sub: '42', email: 'Ann@Example.org', email_verified: true, iat: T - 10, exp: T + 3000 }
let fetched = 0
const keys = googleKeys({ fetch: async () => { fetched++; return new Response(JSON.stringify({ keys: [jwk] }), { headers: { 'cache-control': 'public, max-age=600' } }) }, now: () => NOW })
const verify = (t) => verifyGoogle(t, { clientId: 'client-1', keys, now: () => NOW })

test('a token Google signed for this client is accepted', async () => {
  const c = await verify(token(good))
  assert.equal(c.email, 'Ann@Example.org')
  await verify(token(good))
  assert.equal(fetched, 1, 'keys are kept')
})

test('a token is refused when anything is wrong with it', async () => {
  const other = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey
  const cases = [
    [token(good, { key: other }), /signature/],
    [token({ ...good, aud: 'client-2' }), /another site/],
    [token({ ...good, iss: 'https://evil.example' }), /Not issued by Google/],
    [token({ ...good, exp: T - 3600 }), /expired/],
    [token({ ...good, email_verified: false }), /not verified/],
    [token(good, { kid: 'nope' }), /Unknown signing key/],
    ['not.a.token', /Not a sign-in token/],
    ['', /Not a sign-in token/],
  ]
  for (const [t, why] of cases) await assert.rejects(verify(t), why)
})

test('who an address is comes from the sign-in list, in any case', () => {
  const list = { 'ann@example.org': 'Ann', 'bob@example.org': 'Bob' }
  assert.equal(personFor('Ann@Example.org', list), 'Ann')
  assert.equal(personFor('carol@example.org', list), null)
  assert.equal(personFor('', list), null)
})

test('a session is good until it ends, and only with its secret', async () => {
  let now = NOW
  const s = await signSession({ name: 'Ann', email: 'ann@example.org' }, 'secret', { hours: 8, now: () => now })
  assert.deepEqual(await readSession(s, 'secret', { now: () => now }), { name: 'Ann', email: 'ann@example.org', exp: T + 8 * 3600 })
  assert.equal(await readSession(s, 'other', { now: () => now }), null)
  const [body, sig] = s.split('.')
  const forged = `${Buffer.from(JSON.stringify({ name: 'Bob', email: 'x', exp: T + 9999 })).toString('base64url')}.${sig}`
  assert.equal(await readSession(forged, 'secret', { now: () => now }), null)
  assert.equal(await readSession(`${body}.`, 'secret', { now: () => now }), null)
  now += 9 * 3600 * 1000
  assert.equal(await readSession(s, 'secret', { now: () => now }), null)
  assert.equal(cookieValue('a=1; ledgible_session=xyz; b=2', 'ledgible_session'), 'xyz')
  assert.equal(cookieValue('a=1', 'ledgible_session'), null)
})
