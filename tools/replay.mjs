#!/usr/bin/env node
// Replay a budget year through the console's own store, one event at a time:
// copy the starting year folder, record each step (uploading its file),
// post its banner, publish it, and add a snapshot for the morning after.
// Then build the site.
//
//   node tools/replay.mjs <instance> <script> [--out dir] [--today YYYY-MM-DD]
//        [--no-build]
//
// The script's paths (start, upload) are relative to the instance. Its
// steps are published by its operator and approved by its approver (or
// each of its approvers in turn, until the workflow's rule is met).
// Stops at the first step whose answers do not pass the console's checks.

import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { guessMapping } from '../src/import.js'
import { accountTest } from '../src/year.js'
import { build } from '../src/node/build.js'
import { consoleConfig, openYear } from '../src/node/instance.js'
import { isMain } from '../src/node/main.js'

const nextDay = (iso) => {
  const d = new Date(`${iso}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + 1)
  return d.toISOString().slice(0, 10)
}

// Prepare and approve everything pending: the operator prepares, the
// approvers approve in turn until it is published.
export const publishAll = async (year, { operator, approvers, at, approveAt }) => {
  const p = await year.prepare({ by: operator, at })
  if (p.problems) throw new Error(`prepare: ${p.problems.join(' ')}`)
  for (const by of approvers) {
    const a = await year.approve({ updateId: p.update.id, by, at: approveAt })
    if (a.problems) throw new Error(`approve: ${a.problems.join(' ')}`)
    if (a.published) return a.update
  }
  throw new Error(`update ${p.update.id} was not approved by ${approvers.join(', ')}`)
}

export const replay = async (instance, scriptPath, { out, today, buildSite = true, log = console.log } = {}) => {
  const script = JSON.parse(await readFile(scriptPath, 'utf8'))
  const dir = resolve(out ?? join(instance, 'work', 'replay', script.year))
  await rm(dir, { recursive: true, force: true })
  await mkdir(dir, { recursive: true })
  await cp(join(instance, script.start), dir, { recursive: true })
  const config = await consoleConfig(instance)
  const year = await openYear(instance, dir, config)
  const isAccount = accountTest(config.ledger)
  const approvers = [script.approver ?? script.approvers].flat()
  const results = []
  // A snapshot for the morning after `date` (one per morning).
  const addSnapshot = async (date, title, text) => {
    const y = JSON.parse(await readFile(join(dir, 'year.json'), 'utf8'))
    y.snapshots = [...(y.snapshots ?? []).filter((s) => s.at !== nextDay(date)), { at: nextDay(date), title, text }]
    await writeFile(join(dir, 'year.json'), `${JSON.stringify(y, null, 2)}\n`)
  }
  for (const step of script.steps) {
    // A step with no type only adds a snapshot: a change to the pages alone.
    if (!step.type) {
      await addSnapshot(step.date, step.snapshot, step.text ?? step.snapshot)
      log(`${step.date} (snapshot) ${step.snapshot}`)
      continue
    }
    let upload
    if (step.upload) {
      const grid = await config.readGrid(step.upload, await readFile(join(instance, step.upload)))
      upload = { grid, mapping: { ...guessMapping(grid, isAccount), ...(step.mapping ?? {}) } }
    }
    const at = `${step.answers.date}T21:00:00-04:00`
    const r = await year.record({ type: step.type, answers: step.answers, by: step.by, upload, at })
    if (r.problems) {
      log(`${step.answers.date} ${step.type}: PROBLEMS\n  ${r.problems.join('\n  ')}`)
      throw new Error(`replay stopped at ${step.answers.date} ${step.type}`)
    }
    if (step.banner) await year.postBanner(r.event.id, step.by, at)
    // The next morning: prepared by the operator, approved by the approver.
    if (step.publish !== false) {
      const morning = nextDay(step.answers.date)
      await publishAll(year, { operator: script.operator, approvers, at: `${morning}T09:00:00-04:00`, approveAt: `${morning}T10:00:00-04:00` })
    }
    if (step.snapshot) await addSnapshot(step.answers.date, step.snapshot, step.text ?? `The morning after: ${r.event.timeline?.text ?? step.snapshot}`)
    log(`${step.answers.date} ${config.types[step.type].label}`)
    if (r.event.banner) log(`  banner: ${r.event.banner}`)
    for (const w of r.event.warnings ?? []) log(`  WARNING: ${w}`)
    results.push(r.event)
  }
  if (buildSite) await build(instance, { data: dir, out: join(dir, 'site'), today })
  return { dir, events: results }
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  const flag = (n) => { const i = args.indexOf(n); return i >= 0 ? args.splice(i, 2)[1] : undefined }
  const out = flag('--out'), today = flag('--today')
  const buildSite = !(args.includes('--no-build') && args.splice(args.indexOf('--no-build'), 1))
  const [instance, script] = args
  const { dir } = await replay(resolve(instance), resolve(script), { out: out && resolve(out), today, buildSite })
  console.log(`\nYear folder and site: ${dir}`)
}
