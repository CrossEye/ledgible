// Screenplay's adapter for the hosted Ledgible console: how to act in it, for
// a recorded demo (Screenplay, ../screenplay, drives the stage and records).
// Any instance: types, labels and wording come from its events.json and from
// the console itself; a demo's configuration (in the instance) passes what is
// its own.
//
//   import { ledgibleAdapter } from 'ledgible/tools/screenplay-adapter.mjs'
//   adapter: await ledgibleAdapter({ instance, script, key, milestones, ... })
//
// The console is a demo deployment (worker/index.js: DEMO_KEY): the stage
// page presents the key once, each person's pane is /?as=NAME, the clock is
// set per scene, the repository is reset before a recording, and scenes
// before the recorded range are played quickly through the console's API.
//
// The script is the instance's demo script (demo/2025-26.json for AES):
// scenes of actions { do: setup | record | correct | prepare | approve |
// sendBack | reset | look, who, type, answers, file, column, first, warns,
// banner, plan, key, ref, published, note, comment }, as tools/demo.mjs
// plays them.

import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { applies, types } from '../src/events.js'
import { makeFiles } from './demo.mjs'

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const longDate = (iso) => { const [, m, d] = iso.split('-').map(Number); return `${MONTHS[m - 1]} ${d}` }
const fullDate = (iso) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })
const first = (who) => who?.split(' ')[0] ?? ''

// options:
//   instance     the instance's folder (its events.json, the script's files)
//   script       the demo script
//   key          the demo deployment's key
//   people       [{ name, title }] in the dock, in order
//   milestones   (calendar) => [{ key, date, label }] for the timeline, from
//                the console's calendar; may return more once the calendar
//                shows more (steps after a failed vote): only new ones are
//                added
//   properNouns  words that keep their capital after "Date: " in a title
//   buildTimeout how long to wait for the published site to build (ms)
export const ledgibleAdapter = async ({ instance, script, key, people, milestones = () => [], properNouns = [], buildTimeout = 6 * 60 * 1000 }) => {
  const TYPES = types(JSON.parse(await readFile(join(instance, 'events.json'), 'utf8')))
  const files = await makeFiles(instance, script)
  const names = new Set([...people.map((p) => first(p.name)), ...properNouns, ...MONTHS])
  const lowerFirst = (s) => (names.has(s.split(/[\s',:]/)[0]) ? s : s[0].toLowerCase() + s.slice(1))
  const shown = new Set() // milestone keys on the timeline
  const seenDocs = new Set() // documents already cited (pick them from the list after)

  // The console's API, from the stage page (same origin, the demo cookie),
  // as a given person.
  const api = (ctx, path, body, as) => ctx.page.evaluate(async ([path, body, as]) => {
    const res = await fetch(path, { method: body ? 'POST' : 'GET', headers: { ...(as ? { 'x-ledgible-as': encodeURIComponent(as) } : {}), ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
    const json = await res.json().catch(() => ({}))
    if (!res.ok && !json.problems) throw new Error(`${path}: ${res.status}`)
    return json
  }, [path, body ?? null, as ?? null])
  const must = (r, what) => { if (r.problems) throw new Error(`${what}: ${r.problems.join(' ')}`); return r }

  // Wait for the published site's build started by a change made at `since`
  // (ms): a cut in the video (a build takes a minute or so). Commits that
  // publish nothing start no build, so the newest build is the one; a little
  // slack allows for GitHub's clock.
  const waitForBuild = (ctx, since) => ctx.cut('the site is built', async () => {
    const start = Date.now()
    for (;;) {
      const { run } = await api(ctx, '/api/publishing')
      if (run?.error) throw new Error(run.error)
      if (run && Date.parse(run.at) >= since - 20000 && run.status === 'completed') {
        if (run.conclusion !== 'success') throw new Error(`the site's build did not finish (${run.conclusion}): ${run.url}`)
        return
      }
      if (Date.now() - start > buildTimeout) throw new Error('the site took too long to build')
      await ctx.wait(5000)
    }
  })

  // ---------- fast-forward: the scenes before the recorded range ----------

  const upload = async (ctx, a) => {
    const f = files[a.file]
    const r = must(await api(ctx, '/api/import/read', { name: f.name, b64: f.buffer.toString('base64') }, a.who), `reading ${f.name}`)
    const col = r.columns.find((c) => c.label === a.column)
    if (!col) throw new Error(`${f.name}: no column "${a.column}"`)
    return { uploadId: r.uploadId, mapping: { ...r.mapping, amount: col.col } }
  }
  // Returns the time of the last change that publishes (0 if none).
  const quickly = async (ctx, scenes) => {
    const ids = {}
    let published = 0
    for (const scene of scenes) {
      must(await api(ctx, '/api/demo/today', { date: scene.date }), 'the clock')
      for (const a of scene.actions) {
        if (a.do === 'setup') {
          const keys = (await api(ctx, '/api/calendar', null, a.who)).filter((it) => it.announce && !it.ifFails).map((it) => it.key)
          must(await api(ctx, '/api/calendar/setup', { keys }, a.who), 'setting up the year')
        } else if (a.do === 'record') {
          const r = must(await api(ctx, '/api/events', { type: a.type, answers: a.answers, plan: a.plan, upload: a.file ? await upload(ctx, a) : undefined }, a.who), `${scene.date} ${a.type}`)
          if (a.key) ids[a.key] = r.event.id
          if (a.banner) { published = Date.now(); must(await api(ctx, '/api/banner', { eventId: r.event.id }, a.who), 'the banner') }
          for (const d of a.answers.documents ?? []) seenDocs.add(d.url)
        } else if (a.do === 'correct') {
          const r = must(await api(ctx, '/api/events/correct', { eventId: ids[a.ref], answers: a.answers }, a.who), `correcting ${a.ref}`)
          ids[a.ref] = r.event.id
          for (const d of a.answers.documents ?? []) seenDocs.add(d.url)
        } else if (a.do === 'prepare') {
          must(await api(ctx, '/api/updates/prepare', { note: a.note ?? '' }, a.who), 'preparing')
        } else if (a.do === 'approve' || a.do === 'sendBack') {
          const open = (await api(ctx, '/api/updates', null, a.who)).open
          if (!open) throw new Error(`${scene.date}: no update is waiting`)
          if (a.do === 'approve') published = Date.now()
          must(await api(ctx, `/api/updates/${a.do === 'approve' ? 'approve' : 'send-back'}`, { updateId: open.id, comment: a.comment }, a.who), a.do)
        }
      }
    }
    return published
  }

  // ---------- acting in the console, on camera ----------

  // A person's console, at its home screen. After "Done" the console redraws
  // itself, reading the year again: that wait is cut, and if it does not
  // redraw, it is reloaded, off camera too.
  const home = async (ctx, who) => {
    await ctx.focus(who)
    const f = ctx.frame()
    const ready = f.locator('h2', { hasText: 'Record an event' })
    if (!(await ready.count())) {
      await ctx.cut('the console redraws', async () => {
        try {
          await ready.waitFor({ timeout: 10000 })
        } catch {
          await f.locator('body').evaluate(() => location.reload())
          await ready.waitFor({ timeout: 30000 })
        }
      })
    }
    // An offer to send for approval still showing (it came late): decline.
    const dialog = f.locator('dialog.overlay[open]')
    if (await dialog.count()) {
      await ctx.click(dialog.getByRole('button', { name: /^(Continue working|Stay and keep working)$/ }), 'button')
      await ctx.wait(400)
    }
  }

  // Fill a form to the given answers, acting only where it differs (forms
  // from the calendar, and corrections, start filled in).
  const fillForm = async (ctx, type, answers, slips = []) => {
    const f = ctx.frame()
    for (const q of TYPES[type].questions) {
      if (!applies(q, answers)) continue
      const v = answers[q.id]
      if (q.kind === 'choice') {
        if (!v) continue
        const radio = f.locator(`input[name="${q.id}"][value="${v}"]`)
        if (await radio.count() && !(await radio.isChecked())) { await ctx.click(radio.locator('xpath=..'), 'choice'); await ctx.wait(200) }
        continue
      }
      if (q.kind === 'links') {
        for (const d of v ?? []) {
          const have = await f.locator('[name=doc-url]').evaluateAll((xs) => xs.map((x) => x.value))
          if (have.includes(d.url)) continue
          if (seenDocs.has(d.url) && await f.locator('select.pick-doc').count()) {
            const i = await f.locator('select.pick-doc option').evaluateAll((os, t) => os.findIndex((o) => o.textContent === t), d.title)
            if (i > 0) { await ctx.choose(f.locator('select.pick-doc'), 'list', { index: i }); continue }
          }
          let row = await f.locator('[name=doc-url]').evaluateAll((xs) => xs.findIndex((x) => !x.value))
          if (row < 0) { await ctx.click(f.locator('button.add-doc'), 'button'); row = (await f.locator('.doc-row').count()) - 1 }
          await ctx.typeText(f.locator('.doc-row').nth(row).locator('[name=doc-title]'), d.title)
          await ctx.paste(f.locator('.doc-row').nth(row).locator('[name=doc-url]'), d.url)
        }
        continue
      }
      const box = f.locator(`#q-${q.id}`)
      if (!(await box.count())) continue
      const current = await box.inputValue()
      const target = v ?? ''
      if (current === target) continue
      if (!target) { await ctx.click(box, 'field'); await ctx.page.keyboard.press('Control+A'); await ctx.page.keyboard.press('Backspace'); await ctx.wait(200); continue }
      if (q.kind === 'date') await ctx.typeDate(box, target)
      else if (q.kind === 'count' || q.kind === 'money' || q.kind === 'number') await ctx.typeDigits(box, target, 'number')
      else await ctx.typeText(box, target, q.id === 'explanation' ? slips : [])
    }
    await ctx.wait(400)
  }

  // After a save, the console offers to send for approval (an overlay). If
  // the script's next step is this person preparing, send from it, and say
  // the prepare is done; otherwise keep working.
  const overlay = async (ctx, who, next, at) => {
    const f = ctx.frame()
    const dialog = f.locator('dialog.overlay[open]')
    // The console redraws its home screen first (reading the year: cut),
    // then offers the overlay at once if it has one to offer.
    const ready = f.locator('h2', { hasText: 'Record an event' })
    if (!(await ready.count())) await ctx.cut('the console redraws', () => ready.waitFor({ timeout: 30000 }))
    try { await dialog.waitFor({ timeout: 2000 }) } catch { return false }
    if (next?.do === 'prepare' && next.who === who) {
      ctx.cue(`${first(who)} sends the update for approval, from the offer after saving`)
      if (next.note) await ctx.typeText(dialog.locator('#overlay-note'), next.note, ctx.slipsFor(`${at.si}.${at.ai + 1}.note`))
      await ctx.click(dialog.getByRole('button', { name: 'Send for approval' }), 'button')
      await f.locator('dialog.overlay').waitFor({ state: 'detached', timeout: 30000 })
      await ctx.wait(900)
      return true
    }
    await ctx.click(dialog.getByRole('button', { name: 'Continue working' }), 'button')
    await ctx.wait(400)
    return false
  }

  // The published site, reloaded, showing what changed.
  const showSite = async (ctx, target) => {
    await ctx.focus(null)
    await ctx.reloadMain()
    await ctx.wait(500)
    if (target === 'banner') {
      await ctx.scrollMainTop()
      await ctx.wait(400)
      await ctx.showOnMain('.notice')
    } else if (target?.date) {
      const marked = await ctx.mainFrame().locator('ol.timeline li').evaluateAll((lis, label) => {
        lis.forEach((li) => li.removeAttribute('data-show'))
        const li = lis.find((x) => x.querySelector('.t-date')?.textContent.trim() === label)
        if (li) li.setAttribute('data-show', '1')
        return !!li
      }, target.date)
      if (!(await ctx.showOnMain(marked ? 'ol.timeline li[data-show="1"]' : 'ul.upcoming'))) await ctx.scrollMainTop()
    } else if (!(await ctx.showOnMain('ul.upcoming'))) await ctx.scrollMainTop()
    await ctx.wait(2600)
  }

  const skip = new WeakSet() // actions already done (a prepare sent from the overlay)

  const act = async (ctx, a, at) => {
    const { scene, si, ai } = at
    if (a.do === 'reset' || a.do === 'look' || skip.has(a)) return
    const next = scene.actions[ai + 1]
    if (a.do === 'setup') {
      await home(ctx, a.who)
      await ctx.look(ctx.frame().locator('.calendar ul.plan'), 1800)
      await ctx.click(ctx.frame().getByRole('button', { name: 'Set up the year' }), 'button')
      await ctx.frame().locator('.plan-status').first().waitFor({ timeout: 30000 })
      await ctx.wait(1200)
      if (await overlay(ctx, a.who, next, at)) skip.add(next)
    } else if (a.do === 'record') {
      await home(ctx, a.who)
      const f = ctx.frame()
      if (a.plan) {
        const label = (await api(ctx, '/api/calendar', null, a.who)).find((it) => it.key === a.plan).label
        const li = f.locator('.plan-status li').filter({ has: f.locator('strong', { hasText: label }) }).first()
        await ctx.click(li.getByRole('button', { name: TYPES[a.type].kind === 'announcement' ? /^(Add details|Announce)$/ : 'It happened: record it' }), 'button')
      } else await ctx.click(f.getByRole('button', { name: TYPES[a.type].label, exact: true }), 'button')
      await ctx.wait(700)
      if (a.file) {
        ctx.cue('chooses the spreadsheet')
        await ctx.chooseFile(f.locator('#upload-file'), files[a.file])
        await f.locator('.maps select').first().waitFor({ timeout: 30000 })
        await ctx.wait(500)
        // The amount column: check it, and choose it if the guess was wrong.
        const amount = f.locator('label.map:has-text("Amount for this version") select')
        const chosen = await amount.evaluate((s) => s.selectedOptions[0]?.textContent ?? '')
        if (chosen !== a.column) await ctx.choose(amount, 'list', { label: a.column })
        else await ctx.look(amount, Math.round(600 + 1400 * ctx.pace('column')))
        await ctx.look(f.locator('.report'), Math.round(1200 + 1800 * ctx.pace('report')))
      }
      const slips = ctx.slipsFor(`${si}.${ai}.explanation`)
      if (a.first) {
        await fillForm(ctx, a.type, { ...a.answers, ...a.first.answers }, slips)
        await ctx.click(f.getByRole('button', { name: 'Save', exact: true }), 'button')
        await ctx.wait(600)
        ctx.cue('the console refuses: a mistake caught')
        await ctx.look(f.locator('ul.problems li'), 3200)
      }
      await fillForm(ctx, a.type, a.answers, a.first ? [] : slips)
      if (a.warns) { ctx.cue('a warning to read: not an error'); await ctx.look(f.locator('ul.warnings li'), 3500) }
      await ctx.click(f.getByRole('button', { name: 'Save', exact: true }), 'button')
      await f.locator('h2', { hasText: 'Saved' }).waitFor({ timeout: 30000 }).catch(async () => {
        throw new Error(`not saved: ${await f.locator('ul.problems').first().innerText().catch(() => '?')}`)
      })
      await ctx.wait(700)
      for (const d of a.answers.documents ?? []) seenDocs.add(d.url)
      if (a.banner) {
        const posted = Date.now()
        await ctx.click(f.getByRole('button', { name: 'Post the banner' }), 'button')
        await f.locator('h2', { hasText: 'Posted' }).waitFor({ timeout: 30000 })
        await ctx.wait(500)
        await ctx.click(f.getByRole('button', { name: 'Done' }), 'button')
        if (await overlay(ctx, a.who, next, at)) skip.add(next)
        ctx.cue('the banner goes on the site')
        await waitForBuild(ctx, posted)
        await showSite(ctx, 'banner')
      } else {
        await ctx.click(f.getByRole('button', { name: /^(Not now|Done)$/ }), 'button')
        if (await overlay(ctx, a.who, next, at)) skip.add(next)
      }
    } else if (a.do === 'correct') {
      await home(ctx, a.who)
      const f = ctx.frame()
      const orig = script.scenes.flatMap((s) => s.actions).find((x) => x.key === a.ref)
      if (a.published) await ctx.click(f.locator('summary', { hasText: 'Published steps' }), 'button')
      const scope = a.published ? f.locator('.published-steps li') : f.locator('.update li')
      const li = scope.filter({ hasText: TYPES[orig.type].label }).filter({ hasText: fullDate(a.answers.date) }).first()
      await ctx.click(li.getByRole('button', { name: a.published ? 'Correct this step' : 'Edit this step' }), 'button')
      await ctx.wait(700)
      await fillForm(ctx, orig.type, a.answers)
      for (const d of a.answers.documents ?? []) seenDocs.add(d.url)
      await ctx.click(f.getByRole('button', { name: a.published ? 'Save the correction' : 'Save the changes' }), 'button')
      await f.locator('h2', { hasText: a.published ? 'Corrected' : 'Changed' }).waitFor({ timeout: 30000 })
      await ctx.wait(900)
      await ctx.click(f.getByRole('button', { name: 'Done' }), 'button')
      await ctx.wait(500)
    } else if (a.do === 'prepare') {
      await home(ctx, a.who)
      const f = ctx.frame()
      if (a.note) await ctx.typeText(f.locator('#update-note'), a.note, ctx.slipsFor(`${si}.${ai}.note`))
      await ctx.click(f.getByRole('button', { name: 'Send for approval' }), 'button')
      await f.locator('text=Waiting for approval').waitFor({ timeout: 30000 })
      await ctx.wait(900)
    } else if (a.do === 'approve' || a.do === 'sendBack') {
      await ctx.focus(null)
      await home(ctx, a.who)
      const f = ctx.frame()
      // The approval button beside the manual takes them to it.
      const button = f.locator('.approvals-button:not([hidden])')
      if (await button.count()) {
        await ctx.click(button, 'button')
        await ctx.wait(1200)
      }
      await ctx.look(f.locator('.update.open'), 2000)
      if (a.do === 'approve') {
        if (await f.locator('.decide .warnings').count()) { ctx.cue('an emergency approval, and the console says so'); await ctx.look(f.locator('.decide .warnings'), 2600) }
        const approved = Date.now()
        await ctx.click(f.locator('#approve'), 'button')
        await f.locator('.publishing').waitFor({ timeout: 30000 })
        await ctx.look(f.locator('.publishing'), 1500)
        await waitForBuild(ctx, approved)
        await ctx.wait(1500)
        await ctx.click(f.getByRole('button', { name: 'Done' }), 'button')
        ctx.cue('published: the site shows the change')
        const u = await api(ctx, '/api/updates', null, a.who)
        const done = u.history.find((h) => h.status === 'published')
        const steps = u.events.filter((e) => done?.events.includes(e.id) && e.timeline)
        const newest = steps.sort((p, q) => q.answers.date.localeCompare(p.answers.date))[0]
        await showSite(ctx, newest ? { date: longDate(newest.answers.date) } : null)
      } else {
        await ctx.typeText(f.locator('#send-back-comment'), a.comment)
        await ctx.click(f.getByRole('button', { name: 'Send back' }), 'button')
        await f.locator('h2', { hasText: 'Sent back' }).waitFor({ timeout: 30000 })
        await ctx.wait(900)
        await ctx.click(f.getByRole('button', { name: 'Done' }), 'button')
      }
    }
  }

  // Milestones: those the calendar knows now, then any it comes to know.
  const addMilestones = async (ctx) => {
    const calendar = await api(ctx, '/api/calendar', null, people[0].name)
    const fresh = milestones(calendar).filter((m) => !shown.has(m.key))
    fresh.forEach((m) => shown.add(m.key))
    if (fresh.length) await ctx.stage('milestones', fresh)
    return calendar
  }

  return {
    before: async (ctx) => must(await api(ctx, '/auth/demo', { key }), 'the demo key'),
    prepare: async (ctx, earlier) => {
      must(await api(ctx, '/api/demo/reset', {}), 'resetting the demo')
      const published = await quickly(ctx, earlier)
      if (published) await waitForBuild(ctx, published)
    },
    milestones: async (ctx) => { await addMilestones(ctx); return [] },
    progress: async (ctx) => (await addMilestones(ctx)).filter((it) => it.done).map((it) => it.key),
    scene: async (ctx, scene) => { must(await api(ctx, '/api/demo/today', { date: scene.date }), 'the clock') },
    act,
    title: (scene) => {
      const when = scene.when ?? longDate(scene.date)
      return scene.title.includes(':') ? `${when}, ${lowerFirst(scene.title)}` : `${when}: ${lowerFirst(scene.title)}`
    },
    describe: (a) => {
      const who = first(a.who)
      if (a.do === 'reset' || a.do === 'look' || skip.has(a)) return null
      if (a.do === 'setup') return `${who} sets up the year's calendar`
      if (a.do === 'prepare') return `${who} sends the update for approval`
      if (a.do === 'approve') return `${who} approves the update`
      if (a.do === 'sendBack') return `${who} sends the update back`
      if (a.do === 'correct') return a.published ? `${who} corrects a published step` : `${who} edits the step`
      return `${who}: ${TYPES[a.type]?.label ?? a.type}`
    },
    prose: (s) => s.scenes.flatMap((scene, si) => scene.actions.flatMap((a, ai) => [
      a.do === 'prepare' && a.note && a.note.length > 14 ? { key: `${si}.${ai}.note`, text: a.note } : null,
      a.do === 'record' && a.answers?.explanation ? { key: `${si}.${ai}.explanation`, text: a.answers.explanation } : null,
    ])).filter(Boolean),
  }
}
