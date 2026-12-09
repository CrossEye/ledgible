#!/usr/bin/env node
// Write a workbench: one self-contained HTML file in which part of an
// instance's configuration can be edited, checked and saved. The file saves
// itself (its configuration in a JSON block at the top), and downloads the
// edited configuration files to put back in the instance.
//
//   node tools/workbench.mjs <instance> <workflow|calendar|components> [--out file]
//
// Writes <instance>/work/<Name>.html unless --out is given. The framework's
// own pure modules (workflow.js, calendar.js) are inlined, so the page
// evaluates rules exactly as the build and the console do.
//
//   workflow     people.json and workflow.json: people and their roles, who
//                may act, the approval rule's alternatives, absences and
//                delegations; the rule in plain words; "who could approve?"
//   calendar     calendar.json: the year's items, their date rules and
//                citations, with the dates they give in any year
//   components   components.json and the stage kinds in events.json: the
//                parts voted on separately, and the kinds of version

import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { FRAMEWORK } from '../src/node/load.js'
import { isMain } from '../src/node/main.js'

const BENCHES = {
  workflow: { name: 'Workflow', title: 'Who may do what, and who approves', files: ['people.json', 'workflow.json'], modules: ['src/workflow.js'] },
  calendar: { name: 'Calendar', title: "The year's calendar", files: ['calendar.json'], modules: ['src/calendar.js'] },
  components: { name: 'Components', title: 'What is voted on, and the kinds of version', files: ['components.json', 'events.json'], modules: [] },
}

// A module's code as a plain script, in a scope of its own: only its
// exported names reach the page, so its private helpers cannot clash with
// the workbench's.
const inline = (src) => {
  const names = [...src.matchAll(/^export const (\w+)/gm)].map((m) => m[1])
  const body = src.replace(/^import .*$/gm, '').replace(/^export /gm, '')
  return `const { ${names.join(', ')} } = (() => {\n${body}\nreturn { ${names.join(', ')} }\n})()`
}

export const workbench = async (instance, which) => {
  const b = BENCHES[which]
  if (!b) throw new Error(`no workbench "${which}" (${Object.keys(BENCHES).join(', ')})`)
  const site = JSON.parse(await readFile(join(instance, 'site.json'), 'utf8'))
  const files = {}
  // A file the instance does not have yet starts empty.
  const EMPTY = { 'calendar.json': { format: 1, source: 'the calendar', items: [] }, 'components.json': { components: [{ id: 'budget', name: 'Budget', short: 'Budget' }] } }
  for (const f of b.files) files[f] = JSON.parse(await readFile(join(instance, f), 'utf8').catch(() => 'null')) ?? EMPTY[f] ?? null
  const shell = await readFile(join(FRAMEWORK, 'tools', 'workbench', 'shell.html'), 'utf8')
  const body = await readFile(join(FRAMEWORK, 'tools', 'workbench', `${which}.js`), 'utf8')
  const engine = (await Promise.all(b.modules.map((m) => readFile(join(FRAMEWORK, m), 'utf8')))).map(inline).join('\n')
  const fill = { TITLE: `${b.title}: ${site.name}`, FILE: `${b.name}.html`, CONFIG: JSON.stringify(files, null, 2).replace(/</g, '\\u003c'), ENGINE: engine, BENCH: body }
  return shell.replace(/%(TITLE|FILE|CONFIG|ENGINE|BENCH)%/g, (_, k) => fill[k])
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  const i = args.indexOf('--out')
  const out = i >= 0 ? args.splice(i, 2)[1] : null
  const [inst, which] = args
  const instance = resolve(inst ?? '.')
  const html = await workbench(instance, which)
  const target = resolve(out ?? join(instance, 'work', `${BENCHES[which].name}.html`))
  await mkdir(dirname(target), { recursive: true })
  await writeFile(target, html)
  console.log(`wrote ${target}`)
}
