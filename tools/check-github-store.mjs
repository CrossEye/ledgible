#!/usr/bin/env node
// Try the GitHub store against a real repository: write two files into a
// folder, commit, read them back, change one behind the store's back, check
// the conflict, then remove the folder. Leaves three commits on the branch.
//
//   node tools/check-github-store.mjs <owner/repo> [--branch main] [--dir ledgible-check]
//
// The token is GITHUB_TOKEN, or `gh auth token`. Use a scratch repository.

import { execFileSync } from 'node:child_process'
import { parseArgs } from 'node:util'
import { githubFiles } from '../src/github-files.js'

const { values, positionals } = parseArgs({ allowPositionals: true, options: { branch: { type: 'string', default: 'main' }, dir: { type: 'string', default: 'ledgible-check' } } })
const [repo] = positionals
if (!repo) { console.error('Usage: check-github-store.mjs <owner/repo> [--branch main] [--dir ledgible-check]'); process.exit(2) }
const token = process.env.GITHUB_TOKEN || execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim()
const open = () => githubFiles({ repo, branch: values.branch, dir: values.dir, token })
const ok = (cond, what) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${what}`); if (!cond) process.exitCode = 1 }

const a = open()
await a.write('events.json', '[]\n')
await a.write('files/bytes.bin', new Uint8Array([0, 1, 254, 255]))
console.log(`commit ${await a.commit({ message: 'Check the Ledgible GitHub store', by: 'Checker', skipCi: true })}`)

const b = open()
ok((await b.read('events.json'))?.toString('utf8') === '[]\n', 'a text file reads back')
ok([...(await b.read('files/bytes.bin'))].join() === '0,1,254,255', 'a binary file reads back')
ok((await b.list()).join() === 'events.json,files', 'the folder lists both')

// a reads events.json and means to write it; b changes it first.
await a.read('events.json')
await a.write('events.json', '["a"]\n')
await b.write('events.json', '["b"]\n')
await b.commit({ message: 'Check the Ledgible GitHub store: a change elsewhere', by: 'Checker', skipCi: true })
const conflict = await a.commit({ message: 'unused', skipCi: true }).then(() => null, (e) => e)
ok(conflict?.code === 'conflict', 'a change to a file read is a conflict')

const c = open()
for (const p of ['events.json', 'files/bytes.bin']) await c.remove(p)
await c.commit({ message: 'Check the Ledgible GitHub store: clean up', by: 'Checker', skipCi: true })
ok((await open().list()).length === 0, 'the folder is gone')
