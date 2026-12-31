#!/usr/bin/env node
// Bundle an instance into a Cloudflare Worker (worker/index.js): a folder
// Wrangler can run or deploy.
//
//   node tools/worker.mjs <instance> [--out work/worker] [--repo owner/name]
//        [--branch main] [--year-dir data] [--site-url URL] [--name NAME]
//        [--sign-in file.json] [--kv id] [--notice text] [--settings file] [--local]
//
// --settings names another settings file in the instance in place of
// worker.json (a second deployment, such as a demo: worker-demo.json).
//
// Settings come from the instance's worker.json, then the flags:
//   { "name": "ledgible-aes", "repo": "CrossEye/budget-aes",
//     "branch": "main", "yearDir": "data",
//     "siteUrl": "https://crosseye.github.io/budget-aes/",
//     "appId": 6470344, "installationId": 199543939, "kv": "<namespace id>",
//     "googleClientId": "....apps.googleusercontent.com",
//     "signIn": "../private/sign-in.json",
//     "contact": "the site administrator",
//     "notice": "A line under the console's header (none if empty)" }
//
// signIn (or --sign-in) is who may sign in, { "address": "Person's name" },
// or the path of a JSON file holding that, relative to the instance. Each
// name must be one in people.json. Keep the file out of git if the
// addresses are not to be published.
//
// --local also writes .dev.vars for `wrangler dev`: LOCAL_DEV=1 (act as
// whoever the page says) and GITHUB_TOKEN from `gh auth token`. Never deploy
// with those; they are not deployed (.dev.vars is for wrangler dev only).
//
// Then, in the output folder:
//   npx wrangler dev        (local, against the real repository)
//   npx wrangler deploy     (needs `wrangler login`, the KV namespace and
//                            the GITHUB_APP_KEY secret)

import { execFileSync } from 'node:child_process'
import { cp, mkdir, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, relative, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { manual } from '../src/node/console.js'
import { consoleConfig } from '../src/node/instance.js'
import { FRAMEWORK } from '../src/node/load.js'
import { isMain } from '../src/node/main.js'
import { manualText } from '../src/node/manual.js'

const exists = (p) => readFile(p).then(() => true, () => false)
const posix = (p) => p.replaceAll('\\', '/')

// Every file under dir, as { 'sub/path': text }.
const textsUnder = async (root, dir) => {
  const out = {}
  const entries = await readdir(join(root, dir), { recursive: true, withFileTypes: true }).catch(() => [])
  for (const e of entries) if (e.isFile()) {
    const rel = posix(relative(root, join(e.parentPath, e.name)))
    out[rel] = await readFile(join(root, rel), 'utf8')
  }
  return out
}

// The help buttons' texts, as the local console gives them.
const helpTexts = async (instance, cfg) => {
  const base = JSON.parse(await readFile(join(FRAMEWORK, 'console', 'help.json'), 'utf8'))
  const own = await readFile(join(instance, 'console', 'help.json'), 'utf8').then(JSON.parse, () => ({}))
  const types = Object.fromEntries(Object.entries(cfg.types).filter(([, t]) => t.help).map(([id, t]) => [`type:${id}`, t.help]))
  const questions = Object.fromEntries(Object.entries(cfg.eventsConfig.questionHelp ?? {}).map(([k, v]) => [`q:${k}`, v]))
  return { ...base, ...types, ...questions, ...own }
}

export const bundleWorker = async (instance, opts = {}) => {
  const settings = { branch: 'main', yearDir: 'data', ...(await readFile(join(instance, opts.settings ?? 'worker.json'), 'utf8').then(JSON.parse, () => ({}))), ...opts }
  if (!settings.repo) throw new Error('No repository: give --repo, or "repo" in worker.json')
  const out = resolve(instance, settings.out ?? 'work/worker')
  const cfg = await consoleConfig(instance)
  // Who may sign in: names must be people of the instance.
  const signIn = typeof settings.signIn === 'string'
    ? JSON.parse(await readFile(resolve(instance, settings.signIn), 'utf8'))
    : settings.signIn ?? {}
  const names = new Set(cfg.people.people.map((p) => p.name))
  const strangers = Object.values(signIn).filter((n) => !names.has(n))
  if (strangers.length) throw new Error(`Not in people.json: ${strangers.join(', ')}`)
  // Empty the folder rather than remove it: a terminal may be sitting in it.
  for (const f of await readdir(out).catch(() => [])) await rm(join(out, f), { recursive: true, force: true })
  await mkdir(join(out, 'assets'), { recursive: true })

  // The instance's configuration, templates and pages, and the framework's
  // templates, as text.
  const instanceFiles = {}
  for (const f of await readdir(instance)) {
    if (f.endsWith('.json') && !/^(package|package-lock|worker(-[\w-]+)?)\.json$/.test(f)) instanceFiles[f] = await readFile(join(instance, f), 'utf8')
  }
  Object.assign(instanceFiles, await textsUnder(instance, 'templates'), await textsUnder(instance, 'content'))
  const frameworkFiles = await textsUnder(FRAMEWORK, 'templates')

  // Its modules, as code.
  const mod = async (name, file) => ((await exists(join(instance, file)))
    ? { line: `import * as ${name} from ${JSON.stringify(posix(relative(out, join(instance, file))))}`, name }
    : { line: '', name: 'null' })
  const mods = { categories: await mod('categories', 'categories.mjs'), directives: await mod('directives', 'lib/directives.mjs'), derived: await mod('derived', 'lib/derived.mjs') }
  await writeFile(join(out, 'bundle.js'), [
    '// Made by tools/worker.mjs; do not edit.',
    ...Object.values(mods).map((m) => m.line).filter(Boolean),
    `export const modules = { ${Object.entries(mods).map(([k, m]) => `${k}: ${m.name}`).join(', ')} }`,
    `export const instanceFiles = ${JSON.stringify(instanceFiles)}`,
    `export const frameworkFiles = ${JSON.stringify(frameworkFiles)}`,
    `export const help = ${JSON.stringify(await helpTexts(instance, cfg))}`,
    `export const people = ${JSON.stringify(cfg.people.people.map((p) => p.name))}`,
    '',
  ].join('\n'))
  await writeFile(join(out, 'entry.js'), [
    '// Made by tools/worker.mjs; do not edit.',
    `import { makeWorker } from ${JSON.stringify(posix(relative(out, join(FRAMEWORK, 'worker', 'index.js'))))}`,
    "import * as bundle from './bundle.js'",
    'export default makeWorker(bundle)',
    '',
  ].join('\n'))

  // The console's pages: the framework's, then the instance's; the manual;
  // and the site's own assets under preview/, for each variant.
  const assets = join(out, 'assets')
  await cp(join(FRAMEWORK, 'console'), assets, { recursive: true })
  await cp(join(instance, 'console'), assets, { recursive: true }).catch((e) => { if (e.code !== 'ENOENT') throw e })
  const index = (await readFile(join(assets, 'index.html'), 'utf8'))
    .replace(/\{\{site\.name\}\}/g, cfg.site.name)
    .replace('</head>', '<meta name="ledgible-hosted" content="1">\n</head>')
    .replace(/<p class="practice wrap">.*?<\/p>\n?/, settings.notice ? `<p class="practice wrap">${settings.notice.replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' })[c])}</p>\n` : '')
  await writeFile(join(assets, 'index.html'), index)
  await writeFile(join(assets, 'help.html'), manual(await manualText(instance, cfg), cfg.site))
  // The privacy page names the body and whom to ask ("contact" in
  // worker.json: a name, or a name and address).
  const privacy = (await readFile(join(assets, 'privacy.html'), 'utf8'))
    .replace(/\{\{site\.name\}\}/g, cfg.site.name)
    .replace(/\{\{contact\}\}/g, settings.contact ?? 'the site administrator')
  await writeFile(join(assets, 'privacy.html'), privacy)
  for (const f of ['help.json', 'help.md']) await rm(join(assets, f), { force: true })
  const variants = JSON.parse(instanceFiles['categories.json'] ?? 'null')?.variants
    ?? (await import(new URL(`file:///${posix(join(instance, 'categories.mjs'))}`).href).then((m) => m.default.variants, () => ({ main: { path: '/' } })))
  for (const vc of Object.values(variants)) {
    const dir = join(assets, 'preview', vc.path ?? '/')
    await cp(join(FRAMEWORK, 'assets'), dir, { recursive: true })
    await cp(join(instance, 'assets'), dir, { recursive: true }).catch((e) => { if (e.code !== 'ENOENT') throw e })
  }

  const wrangler = {
    $schema: posix(relative(out, join(FRAMEWORK, 'node_modules', 'wrangler', 'config-schema.json'))),
    name: settings.name ?? `ledgible-${posix(instance).split('/').pop()}`,
    main: 'entry.js',
    compatibility_date: '2026-12-01',
    compatibility_flags: ['nodejs_compat'],
    assets: { directory: 'assets', binding: 'ASSETS' },
    vars: {
      REPO: settings.repo, BRANCH: settings.branch, YEAR_DIR: settings.yearDir, SITE_URL: settings.siteUrl ?? '',
      APP_ID: String(settings.appId ?? ''), INSTALLATION_ID: String(settings.installationId ?? ''),
      GOOGLE_CLIENT_ID: settings.googleClientId ?? '',
      SIGN_IN: signIn,
    },
    kv_namespaces: [{ binding: 'LEDGIBLE', id: settings.kv ?? 'local-only' }],
    limits: { cpu_ms: 30000 },
    observability: { enabled: true },
  }
  await writeFile(join(out, 'wrangler.jsonc'), `// Made by tools/worker.mjs; do not edit.\n${JSON.stringify(wrangler, null, 2)}\n`)
  if (settings.local) {
    const token = execFileSync('gh', ['auth', 'token'], { encoding: 'utf8' }).trim()
    await writeFile(join(out, '.dev.vars'), `LOCAL_DEV=1\nGITHUB_TOKEN=${token}\n`)
  }
  return { out, name: wrangler.name }
}

if (isMain(import.meta.url)) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    out: { type: 'string' }, repo: { type: 'string' }, branch: { type: 'string' }, 'year-dir': { type: 'string' },
    'site-url': { type: 'string' }, name: { type: 'string' }, local: { type: 'boolean' }, 'sign-in': { type: 'string' }, kv: { type: 'string' }, notice: { type: 'string' }, settings: { type: 'string' },
  } })
  const opts = Object.fromEntries(Object.entries({ out: values.out, repo: values.repo, branch: values.branch, yearDir: values['year-dir'], siteUrl: values['site-url'], name: values.name, local: values.local, signIn: values['sign-in'] && resolve(values['sign-in']), kv: values.kv, notice: values.notice, settings: values.settings }).filter(([, v]) => v !== undefined))
  const r = await bundleWorker(resolve(positionals[0] ?? '.'), opts)
  console.log(`Worker ${r.name} in ${r.out}`)
}
