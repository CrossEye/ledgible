// Tokens for a GitHub App installation, with WebCrypto only, so it runs in a
// Worker as well as in Node.
//
//   const token = appToken({ appId, installationId, privateKey, fetch })
//   await token()   // an installation token, renewed shortly before it ends
//
// privateKey is the .pem GitHub gives (PKCS#1, "BEGIN RSA PRIVATE KEY") or
// the same key as PKCS#8 ("BEGIN PRIVATE KEY"). The app signs a short JWT
// (RS256) and trades it for an installation token, which lasts an hour.

const der = (pem) => Uint8Array.from(atob(pem.replace(/-----[^-]+-----/g, '').replace(/\s/g, '')), (c) => c.charCodeAt(0))

// DER lengths and the PKCS#8 wrapping of a PKCS#1 RSA key.
const len = (n) => (n < 0x80 ? [n] : n < 0x100 ? [0x81, n] : n < 0x10000 ? [0x82, n >> 8, n & 0xff] : [0x83, n >> 16, (n >> 8) & 0xff, n & 0xff])
const RSA_ALGORITHM = [0x30, 0x0d, 0x06, 0x09, 0x2a, 0x86, 0x48, 0x86, 0xf7, 0x0d, 0x01, 0x01, 0x01, 0x05, 0x00]
export const pkcs1to8 = (pkcs1) => {
  const octets = [0x04, ...len(pkcs1.length)]
  const body = [0x02, 0x01, 0x00, ...RSA_ALGORITHM, ...octets]
  const out = new Uint8Array(1 + len(body.length + pkcs1.length).length + body.length + pkcs1.length)
  const head = [0x30, ...len(body.length + pkcs1.length), ...body]
  out.set(head)
  out.set(pkcs1, head.length)
  return out
}

export const importKey = (pem) => {
  if (!/-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(String(pem ?? ''))) {
    return Promise.reject(new Error(`The GitHub App's private key is ${pem ? 'not a PEM private key' : 'missing or empty'}`))
  }
  const bytes = der(pem)
  const pkcs8 = /BEGIN RSA PRIVATE KEY/.test(pem) ? pkcs1to8(bytes) : bytes
  return crypto.subtle.importKey('pkcs8', pkcs8, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['sign'])
}

const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/=+$/, '').replace(/\+/g, '-').replace(/\//g, '_')
const b64urlText = (s) => b64url(new TextEncoder().encode(s))

// The app's own JWT: issued a minute ago (clocks drift), good for nine.
export const appJwt = async (appId, key, now = Date.now()) => {
  const iat = Math.floor(now / 1000) - 60
  const head = `${b64urlText(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64urlText(JSON.stringify({ iat, exp: iat + 600, iss: String(appId) }))}`
  const sig = await crypto.subtle.sign('RSASSA-PKCS1-v1_5', key, new TextEncoder().encode(head))
  return `${head}.${b64url(sig)}`
}

export const appToken = ({ appId, installationId, privateKey, fetch = globalThis.fetch, api = 'https://api.github.com', now = () => Date.now() }) => {
  let key = null
  let held = null // { token, expires (ms) }
  let pending = null
  const renew = async () => {
    key ??= await importKey(privateKey)
    const res = await fetch(`${api}/app/installations/${installationId}/access_tokens`, {
      method: 'POST',
      headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28', 'user-agent': 'ledgible', authorization: `Bearer ${await appJwt(appId, key, now())}` },
    })
    if (!res.ok) throw new Error(`GitHub App token: ${res.status} ${await res.text().catch(() => '')}`)
    const t = await res.json()
    held = { token: t.token, expires: Date.parse(t.expires_at) }
    return held.token
  }
  // Renewed five minutes before it ends; one renewal at a time.
  return async () => {
    if (held && held.expires - now() > 5 * 60 * 1000) return held.token
    pending ??= renew().finally(() => { pending = null })
    return pending
  }
}
