// The store's view of a year folder in a GitHub repository: the interface of
// node/files.js (read, write, remove, list), plus commit and discard. Plain
// fetch, so it runs in Node, a Worker or a browser.
//
//   githubFiles({ repo: 'owner/name', branch, dir, token, fetch, api })
//
//   token     a string, or a function returning one (or a promise of one),
//             asked for before every request, so it may renew itself
//   dir       the year folder in the repository ('' for its root)
//   cache     optional: { blobs, trees, commits }, Maps kept between
//             requests (a Worker's), of what never changes once made: file
//             contents, trees and commits by their sha. Then reading the
//             branch's head is one request when nothing else has changed.
//
// Reads come from one commit of the branch, read when first needed. Writes
// and removals are held until commit(), which sends them all as one commit
// and moves the branch only if it has not moved since. If it has, and no
// file this operation read or wrote has changed, the commit is made again on
// the new head; otherwise commit() fails with code 'conflict', the held
// writes are dropped, and the next read starts from the new head, so the
// operation can simply be run again.
//
//   commit({ message, by, for, skipCi, author })
//             the commit's sha, or null if nothing was written. `by` and
//             `for` become Ledgible-By and Ledgible-For trailers (the
//             person who acted, and whom they acted for).
//   discard() drops held writes and starts again from the branch's head.

const enc = new TextEncoder()
const dec = new TextDecoder()

// What read() returns: bytes, and toString('utf8') as a Buffer has, which
// is all the store asks of them.
const bytes = (u8) => {
  if (globalThis.Buffer) return globalThis.Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength)
  const b = new Uint8Array(u8)
  b.toString = () => dec.decode(b)
  return b
}
const toBytes = (data) => (typeof data === 'string' ? enc.encode(data) : new Uint8Array(data.buffer ?? data, data.byteOffset ?? 0, data.byteLength ?? data.length))

const toBase64 = (u8) => {
  let s = ''
  for (let i = 0; i < u8.length; i += 0x8000) s += String.fromCharCode(...u8.subarray(i, i + 0x8000))
  return btoa(s)
}
const fromBase64 = (s) => Uint8Array.from(atob(s.replace(/\s/g, '')), (c) => c.charCodeAt(0))

const clean = (p) => p.split('/').filter((x) => x && x !== '.').join('/')
const join = (...ps) => clean(ps.join('/'))

export const trailers = ({ by, for: onBehalf } = {}) =>
  [by && `Ledgible-By: ${by}`, onBehalf && onBehalf !== by && `Ledgible-For: ${onBehalf}`].filter(Boolean)

export const commitMessage = ({ message = 'Update from the console', skipCi, ...who } = {}) => {
  const head = skipCi ? `${message} [skip ci]` : message
  const t = trailers(who)
  return t.length ? `${head}\n\n${t.join('\n')}\n` : `${head}\n`
}

export class GitHubError extends Error {
  constructor (message, { status, code } = {}) {
    super(message)
    this.status = status
    this.code = code
  }
}

// A call to the GitHub API for one repository: request(method, path, body)
// resolves to the JSON (null for 204) or fails with a GitHubError.
export const githubRequest = ({ repo, token, fetch = globalThis.fetch, api = 'https://api.github.com' }) => async (method, path, body) => {
  const t = typeof token === 'function' ? await token() : token
  const res = await fetch(`${api}/repos/${repo}${path}`, {
    method,
    headers: {
      accept: 'application/vnd.github+json',
      'x-github-api-version': '2022-11-28',
      'user-agent': 'ledgible',
      ...(t ? { authorization: `Bearer ${t}` } : {}),
      ...(body ? { 'content-type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  if (res.ok) return res.status === 204 ? null : res.json()
  const text = await res.text().catch(() => '')
  let msg = text
  try { msg = JSON.parse(text).message ?? text } catch {}
  throw new GitHubError(`GitHub ${method} ${path}: ${res.status} ${msg}`, { status: res.status })
}

export const githubFiles = ({ repo, branch = 'main', dir = '', token, fetch = globalThis.fetch, api = 'https://api.github.com', cache = {} }) => {
  const blobs = cache.blobs ?? new Map() // sha -> Uint8Array
  const trees = cache.trees ?? new Map() // tree sha -> Map(path -> { sha, mode })
  const commits = cache.commits ?? new Map() // commit sha -> tree sha
  const root = clean(dir)
  const full = (p) => join(root, p)

  const request = githubRequest({ repo, token, fetch, api })

  // The branch's head: its commit, and every file in it (path -> blob sha).
  const head = async () => {
    const ref = await request('GET', `/git/ref/heads/${branch}`)
    const commit = ref.object.sha
    if (!commits.has(commit)) commits.set(commit, (await request('GET', `/git/commits/${commit}`)).tree.sha)
    const treeSha = commits.get(commit)
    if (!trees.has(treeSha)) {
      const t = await request('GET', `/git/trees/${treeSha}?recursive=1`)
      if (t.truncated) throw new GitHubError(`The tree of ${repo} is too large to read at once`)
      trees.set(treeSha, new Map(t.tree.filter((e) => e.type === 'blob').map((e) => [e.path, { sha: e.sha, mode: e.mode }])))
    }
    return { commit, tree: trees.get(treeSha) }
  }

  let base = null // { commit, tree }
  const held = new Map() // full path -> Uint8Array, or null for a removal
  const seen = new Set() // full paths read since the last commit

  const ready = async () => (base ??= await head())

  const blob = async (sha) => {
    if (!blobs.has(sha)) {
      const b = await request('GET', `/git/blobs/${sha}`)
      blobs.set(sha, b.encoding === 'base64' ? fromBase64(b.content) : enc.encode(b.content))
    }
    return blobs.get(sha)
  }

  const read = async (p) => {
    const f = full(p)
    if (held.has(f)) return held.get(f) && bytes(held.get(f))
    const { tree } = await ready()
    seen.add(f)
    const e = tree.get(f)
    return e ? bytes(await blob(e.sha)) : null
  }

  const write = async (p, data) => { await ready(); held.set(full(p), toBytes(data)) }
  const remove = async (p) => { await ready(); held.set(full(p), null) }

  // Names in a folder: files and folders, as the branch has them with the
  // held writes applied.
  const list = async (p = '.') => {
    const { tree } = await ready()
    const d = full(p)
    const prefix = d ? `${d}/` : ''
    const paths = new Set(tree.keys())
    for (const [f, v] of held) v ? paths.add(f) : paths.delete(f)
    const names = new Set()
    for (const f of paths) if (f.startsWith(prefix)) names.add(f.slice(prefix.length).split('/')[0])
    return [...names].sort()
  }

  const discard = () => { held.clear(); seen.clear(); base = null }

  // One commit of the held writes on `on`; the new commit's sha and tree.
  const make = async (on, message, author) => {
    const entries = []
    for (const [path, data] of held) {
      if (data === null) {
        if (on.tree.has(path)) entries.push({ path, mode: '100644', type: 'blob', sha: null })
        continue
      }
      const b = await request('POST', '/git/blobs', { content: toBase64(data), encoding: 'base64' })
      blobs.set(b.sha, data)
      entries.push({ path, mode: on.tree.get(path)?.mode ?? '100644', type: 'blob', sha: b.sha })
    }
    if (!commits.has(on.commit)) commits.set(on.commit, (await request('GET', `/git/commits/${on.commit}`)).tree.sha)
    const tree = await request('POST', '/git/trees', { base_tree: commits.get(on.commit), tree: entries })
    const commit = await request('POST', '/git/commits', { message, tree: tree.sha, parents: [on.commit], ...(author ? { author } : {}) })
    const next = new Map(on.tree)
    for (const e of entries) e.sha === null ? next.delete(e.path) : next.set(e.path, { sha: e.sha, mode: e.mode })
    commits.set(commit.sha, tree.sha)
    trees.set(tree.sha, next)
    return { commit: commit.sha, tree: next }
  }

  // Did any file this operation touched change between two heads?
  const touchedChanged = (a, b) => [...seen, ...held.keys()].some((f) => a.tree.get(f)?.sha !== b.tree.get(f)?.sha)

  const commit = async (opts = {}) => {
    if (held.size === 0) { seen.clear(); return null }
    const message = commitMessage(opts)
    let on = await ready()
    for (let tries = 0; ; tries++) {
      const made = await make(on, message, opts.author)
      try {
        await request('PATCH', `/git/refs/heads/${branch}`, { sha: made.commit, force: false })
        base = made
        held.clear()
        seen.clear()
        return made.commit
      } catch (e) {
        if (e.status !== 422 || tries >= 3) throw e
        const now = await head()
        if (touchedChanged(on, now)) {
          discard()
          throw new GitHubError('Someone else changed this year while you were working. Please try again.', { status: 409, code: 'conflict' })
        }
        on = now
      }
    }
  }

  return { repo, branch, dir: root, read, write, remove, list, commit, discard, head: async () => (await ready()).commit }
}
