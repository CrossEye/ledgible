// A small in-memory GitHub: the Git Data API calls github-files.js makes,
// as a fetch function. Commits, trees and blobs are kept by content hash;
// moving a branch without force must be a fast-forward, as on GitHub.

import { createHash } from 'node:crypto'

const sha = (kind, s) => createHash('sha1').update(`${kind}\0${s}`).digest('hex')

export const fakeGitHub = (files = {}, { branch = 'main' } = {}) => {
  const blobs = new Map() // sha -> base64
  const trees = new Map() // sha -> Map(path -> { sha, mode })
  const commits = new Map() // sha -> { tree, parents, message, author }
  const refs = new Map()
  const calls = []

  const putBlob = (b64) => { const s = sha('blob', b64); blobs.set(s, b64); return s }
  const putTree = (m) => {
    const s = sha('tree', JSON.stringify([...m].sort()))
    trees.set(s, new Map(m))
    return s
  }
  const putCommit = (c) => { const s = sha('commit', JSON.stringify(c)); commits.set(s, c); return s }

  const start = new Map(Object.entries(files).map(([p, text]) => [p, { sha: putBlob(Buffer.from(text).toString('base64')), mode: '100644' }]))
  refs.set(branch, putCommit({ tree: putTree(start), parents: [], message: 'Start' }))

  const ancestors = (s, out = new Set()) => {
    if (!s || out.has(s)) return out
    out.add(s)
    for (const p of commits.get(s).parents) ancestors(p, out)
    return out
  }

  const json = (status, body) => new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

  const tags = new Map()
  const handle = (method, path, body) => {
    let m
    if (method === 'GET' && (m = path.match(/^\/git\/ref\/heads\/(.+)$/))) {
      return refs.has(m[1]) ? json(200, { object: { sha: refs.get(m[1]) } }) : json(404, { message: 'Not Found' })
    }
    if (method === 'GET' && (m = path.match(/^\/git\/ref\/tags\/(.+)$/))) {
      return tags.has(m[1]) ? json(200, { object: { sha: tags.get(m[1]), type: 'commit' } }) : json(404, { message: 'Not Found' })
    }
    if (method === 'DELETE' && (m = path.match(/^\/git\/refs\/heads\/(.+)$/))) {
      return refs.delete(m[1]) ? new Response(null, { status: 204 }) : json(422, { message: 'Reference does not exist' })
    }
    if (method === 'PATCH' && (m = path.match(/^\/git\/refs\/heads\/(.+)$/))) {
      if (!commits.has(body.sha)) return json(422, { message: 'Object does not exist' })
      if (!body.force && !ancestors(body.sha).has(refs.get(m[1]))) return json(422, { message: 'Update is not a fast forward' })
      refs.set(m[1], body.sha)
      return json(200, { object: { sha: body.sha } })
    }
    if (method === 'GET' && (m = path.match(/^\/git\/commits\/(\w+)$/))) {
      const c = commits.get(m[1])
      return c ? json(200, { sha: m[1], tree: { sha: c.tree }, parents: c.parents.map((p) => ({ sha: p })), message: c.message }) : json(404, { message: 'Not Found' })
    }
    if (method === 'GET' && (m = path.match(/^\/git\/trees\/(\w+)\?recursive=1$/))) {
      const t = trees.get(m[1])
      return json(200, { sha: m[1], truncated: false, tree: [...t].map(([p, e]) => ({ path: p, type: 'blob', ...e })) })
    }
    if (method === 'GET' && (m = path.match(/^\/git\/blobs\/(\w+)$/))) {
      return blobs.has(m[1]) ? json(200, { sha: m[1], encoding: 'base64', content: blobs.get(m[1]) }) : json(404, { message: 'Not Found' })
    }
    if (method === 'POST' && path === '/git/blobs') {
      const b64 = body.encoding === 'base64' ? body.content : Buffer.from(body.content).toString('base64')
      return json(201, { sha: putBlob(b64) })
    }
    if (method === 'POST' && path === '/git/trees') {
      const t = new Map(body.base_tree ? trees.get(body.base_tree) : [])
      for (const e of body.tree) e.sha === null ? t.delete(e.path) : t.set(e.path, { sha: e.sha, mode: e.mode })
      return json(201, { sha: putTree(t) })
    }
    if (method === 'POST' && path === '/git/commits') {
      return json(201, { sha: putCommit({ tree: body.tree, parents: body.parents, message: body.message, author: body.author, at: calls.length }) })
    }
    return json(404, { message: `No fake for ${method} ${path}` })
  }

  const fetch = async (url, { method = 'GET', headers = {}, body } = {}) => {
    const path = url.replace(/^https:\/\/api\.github\.com\/repos\/[^/]+\/[^/]+/, '')
    calls.push({ method, path, auth: headers.authorization })
    return handle(method, path, body ? JSON.parse(body) : undefined)
  }

  // Test helpers: the files at a branch's head, its commits' messages, and
  // a commit made behind the store's back.
  const filesAt = (b = branch) => Object.fromEntries([...trees.get(commits.get(refs.get(b)).tree)].map(([p, e]) => [p, Buffer.from(blobs.get(e.sha), 'base64').toString('utf8')]))
  const log = (b = branch) => {
    const out = []
    for (let s = refs.get(b); s; s = commits.get(s).parents[0]) out.push(commits.get(s).message)
    return out
  }
  const push = (changes, message = 'Elsewhere', b = branch) => {
    const parent = refs.get(b)
    const t = new Map(trees.get(commits.get(parent).tree))
    for (const [p, text] of Object.entries(changes)) text === null ? t.delete(p) : t.set(p, { sha: putBlob(Buffer.from(text).toString('base64')), mode: '100644' })
    refs.set(b, putCommit({ tree: putTree(t), parents: [parent], message }))
  }

  // A lightweight tag at a branch's head; a branch at a commit.
  const tag = (name, b = branch) => tags.set(name, refs.get(b))
  const setBranch = (name, sha) => refs.set(name, sha)
  const head = (b = branch) => refs.get(b) ?? null

  return { fetch, calls, filesAt, log, push, tag, setBranch, head }
}
