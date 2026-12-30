// Sign-in for the hosted console, with WebCrypto only: Google ID tokens
// (from Google Identity Services in the page) checked against Google's
// published keys, and a session cookie signed with the Worker's own secret.
//
//   const google = googleKeys({ fetch })          // keys, cached as Google says
//   const claims = await verifyGoogle(idToken, { clientId, keys: google })
//   const cookie = await signSession({ email, name }, secret, { hours: 8 })
//   const session = await readSession(cookieValue, secret)   // or null
//
// Who an address is comes from the deployment's sign-in list ({ address:
// person's name }), never from the token's own name.

const enc = new TextEncoder()
const dec = new TextDecoder()

const fromB64url = (s) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/').padEnd(Math.ceil(s.length / 4) * 4, '=')), (c) => c.charCodeAt(0))
const toB64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')

export class SignInError extends Error {}

const GOOGLE_CERTS = 'https://www.googleapis.com/oauth2/v3/certs'
const ISSUERS = ['accounts.google.com', 'https://accounts.google.com']

// Google's signing keys (JWKs by kid), kept as long as its Cache-Control
// allows, and fetched again when a token names a key not yet seen.
export const googleKeys = ({ fetch = globalThis.fetch, url = GOOGLE_CERTS, now = () => Date.now() } = {}) => {
  let held = null // { keys: Map(kid -> CryptoKey), until }
  const load = async () => {
    const res = await fetch(url)
    if (!res.ok) throw new SignInError(`Google's keys could not be read (${res.status})`)
    const maxAge = Number((res.headers.get('cache-control') ?? '').match(/max-age=(\d+)/)?.[1] ?? 3600)
    const { keys } = await res.json()
    const imported = await Promise.all(keys.filter((k) => k.kty === 'RSA').map(async (k) => [k.kid,
      await crypto.subtle.importKey('jwk', { kty: k.kty, n: k.n, e: k.e, alg: 'RS256', ext: true }, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify'])]))
    held = { keys: new Map(imported), until: now() + maxAge * 1000 }
    return held.keys
  }
  return async (kid) => {
    if (!held || held.until < now() || !held.keys.has(kid)) await load()
    return held.keys.get(kid) ?? null
  }
}

// The token's claims, if Google signed it for this client and it is still
// good, for a verified address; otherwise a SignInError.
export const verifyGoogle = async (token, { clientId, keys, now = () => Date.now() }) => {
  const parts = String(token ?? '').split('.')
  if (parts.length !== 3) throw new SignInError('Not a sign-in token')
  let head, claims
  try {
    head = JSON.parse(dec.decode(fromB64url(parts[0])))
    claims = JSON.parse(dec.decode(fromB64url(parts[1])))
  } catch { throw new SignInError('Not a sign-in token') }
  if (head.alg !== 'RS256') throw new SignInError('Unexpected token algorithm')
  const key = await keys(head.kid)
  if (!key) throw new SignInError('Unknown signing key')
  const ok = await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, fromB64url(parts[2]), enc.encode(`${parts[0]}.${parts[1]}`))
  if (!ok) throw new SignInError('The token\'s signature is not Google\'s')
  const t = Math.floor(now() / 1000)
  if (!ISSUERS.includes(claims.iss)) throw new SignInError('Not issued by Google')
  if (claims.aud !== clientId) throw new SignInError('Issued for another site')
  if (!(claims.exp > t - 60)) throw new SignInError('The sign-in has expired')
  if (claims.email_verified !== true && claims.email_verified !== 'true') throw new SignInError('The address is not verified')
  return claims
}

// The person an address belongs to, from the sign-in list (any case).
export const personFor = (email, list = {}) => {
  const want = String(email ?? '').trim().toLowerCase()
  const hit = Object.entries(list).find(([a]) => a.trim().toLowerCase() === want)
  return hit ? hit[1] : null
}

// Sessions: base64url(JSON).base64url(HMAC-SHA256), the secret being the
// Worker's SESSION_KEY.
const hmacKey = (secret) => crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])

export const signSession = async (data, secret, { hours = 8, now = () => Date.now() } = {}) => {
  const body = toB64url(enc.encode(JSON.stringify({ ...data, exp: Math.floor(now() / 1000) + hours * 3600 })))
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(body))
  return `${body}.${toB64url(sig)}`
}

export const readSession = async (value, secret, { now = () => Date.now() } = {}) => {
  const [body, sig] = String(value ?? '').split('.')
  if (!body || !sig || !secret) return null
  let ok = false
  try { ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), fromB64url(sig), enc.encode(body)) } catch { return null }
  if (!ok) return null
  const data = JSON.parse(dec.decode(fromB64url(body)))
  return data.exp > Math.floor(now() / 1000) ? data : null
}

export const cookieValue = (header, name) => (String(header ?? '').split(/;\s*/).find((c) => c.startsWith(`${name}=`)) ?? '').slice(name.length + 1) || null
