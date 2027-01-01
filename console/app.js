// Budget console page: home (current banner, recent events, record buttons),
// a form per event type built from its questions, then save and the offer to
// post the banner. Text from the server goes in with textContent only.
// What a person may do, the help texts and the event types all come from
// the server, from the instance's configuration.

let HELP = {}

const app = document.getElementById('app')
const who = document.getElementById('who')
// ?as=Name opens the console as that person (the demo video's panes); the
// choice is then not remembered, so panes do not affect one another.
const AS = new URLSearchParams(location.search).get('as')
who.addEventListener('change', () => { if (!AS) localStorage.setItem('who', who.value); home() })

// Waiting on the server. After a moment, a bar across the top and
// "Working…" say that something is happening, and the page is marked busy
// for screen readers; while a change is being sent, buttons rest, so a
// second click cannot send it twice. Background checks pass quiet.
const busy = document.createElement('div')
busy.className = 'busy'
busy.hidden = true
busy.setAttribute('role', 'status')
busy.append(Object.assign(document.createElement('span'), { className: 'busy-bar' }), Object.assign(document.createElement('span'), { className: 'busy-text', textContent: 'Working…' }))
document.body.prepend(busy)
let waiting = 0
let changing = 0
let showTimer = null
const track = async (promise, { change = false } = {}) => {
  if (waiting++ === 0) showTimer = setTimeout(() => { busy.hidden = false; app.setAttribute('aria-busy', 'true') }, 200)
  if (change && changing++ === 0) document.body.classList.add('sending')
  try {
    return await promise
  } finally {
    if (change && --changing === 0) document.body.classList.remove('sending')
    if (--waiting === 0) { clearTimeout(showTimer); busy.hidden = true; app.removeAttribute('aria-busy') }
  }
}

// The person chosen above goes with every request. The local console acts
// as that person; a hosted one ignores it and uses the person signed in.
const api = async (path, data, { quiet = false } = {}) => {
  const headers = { 'x-ledgible-as': encodeURIComponent(who.value || AS || '') }
  const req = fetch(path, data ? { method: 'POST', headers: { ...headers, 'content-type': 'application/json' }, body: JSON.stringify(data) } : { headers })
  const res = quiet ? await req : await track(req, { change: !!data && !/^\/api\/(check|import)/.test(path) })
  const body = await res.json().catch(() => ({ problems: [`The console's server did not answer properly (${res.status}).`] }))
  // A failure of the server itself (not a problem with what was entered)
  // is shown at once, rather than leaving the page half drawn.
  if (res.status >= 500) {
    document.getElementById('app').prepend(Object.assign(document.createElement('p'), {
      className: 'server-error', role: 'alert',
      textContent: `Something went wrong on the console's server: ${(body.problems ?? []).join(' ') || res.status}`,
    }))
    throw new Error(`${path}: ${res.status}`)
  }
  return body
}

// el('p', { class: 'x' }, 'text', child, ...)
const el = (tag, attrs = {}, ...kids) => {
  const e = document.createElement(tag)
  for (const [k, v] of Object.entries(attrs)) {
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v)
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v)
  }
  for (const k of kids.flat()) if (k != null) e.append(k instanceof Node ? k : document.createTextNode(String(k)))
  return e
}

// A help button: ? in a circle that opens a short answer, with a link to
// the manual's section. help(key) is null when there is no text for key.
let openPop = null
const closePop = () => { if (openPop) { openPop.hidden = true; openPop.previousSibling.setAttribute('aria-expanded', 'false'); openPop = null } }
document.addEventListener('click', (e) => { if (openPop && !openPop.parentNode.contains(e.target)) closePop() })
document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closePop() })
const help = (key, ...more) => {
  const entry = [key, ...more].map((k) => HELP[k]).find(Boolean)
  if (!entry) return null
  const [text, anchor] = entry
  const pop = el('span', { class: 'help-pop', role: 'note', hidden: true }, text, ' ',
    el('a', { href: `/help.html#${anchor}`, target: 'help' }, 'More in the manual'))
  const button = el('button', { type: 'button', class: 'help', 'aria-label': 'Help', 'aria-expanded': 'false', onclick: (e) => {
    e.preventDefault()
    e.stopPropagation()
    const was = openPop === pop
    closePop()
    if (!was) { pop.hidden = false; button.setAttribute('aria-expanded', 'true'); openPop = pop }
  } }, '?')
  return el('span', { class: 'help-wrap' }, button, pop)
}

// Documents cited so far in the year, for the picker; today's date.
let cited = []
let today = new Date().toISOString().slice(0, 10)

const longDate = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })
let types = {}

const dateTime = (iso) => new Date(iso).toLocaleString('en-US', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })
// people: [{ name, title, may: { record, prepare, wording, banner, correct } }]
let people = []
let calendarSource = null
const can = (name, action) => !!people.find((p) => p.name === name)?.may[action]
const whoMay = (action) => people.filter((p) => p.may[action]).map((p) => p.name)
const orList = (names) => (names.length <= 2 ? names.join(' or ') : `${names.slice(0, -1).join(', ')} or ${names.at(-1)}`)
const announcementType = () => Object.keys(types).find((id) => types[id].kind === 'announcement')

// Where the host builds the published site itself (the hosted console:
// GitHub Actions), how its latest build is going, kept up to date until it
// finishes. sha: the commit to wait for (an approval just made).
const publishing = (sha = null) => {
  const line = el('p', { class: 'publishing', role: 'status' })
  const show = (text, link) => line.replaceChildren(text, ...(link ? [' ', el('a', { href: link.href, target: '_blank' }, link.text)] : []))
  const started = Date.now()
  const check = async () => {
    if (!line.isConnected && Date.now() - started > 2000) return
    const { run } = await api('/api/publishing', undefined, { quiet: true }).catch(() => ({ run: null }))
    if (!run) { if (!sha) line.remove(); else show('The site will be rebuilt shortly.'); return }
    if (run.error) { show(`The site's builds could not be checked: ${run.error}.`); return }
    if (sha && run.sha !== sha) {
      if (Date.now() - started > 120000) { show("The site's build has not started yet. Check again later."); return }
      show('Starting to build the site…')
      return setTimeout(check, 5000)
    }
    // A demo's story has its own dates: the real time of a build would not
    // fit it, so a demo leaves the time out.
    const when = (fmt) => (auth?.demo ? '' : ` (${fmt})`)
    if (run.status !== 'completed') {
      show(`Building the site${when(`started ${new Date(run.at).toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`)}…`, { href: run.url, text: 'Details' })
      return Date.now() - started < 15 * 60000 ? setTimeout(check, 8000) : null
    }
    if (run.conclusion === 'success') show(`The published site is up to date${when(`built ${new Date(run.at).toLocaleString('en-US', { month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' })}`)}.`, { href: '/site/index.html', text: 'See it' })
    else show(`The last build of the site did not finish (${run.conclusion}). The site still shows the version before it.`, { href: run.url, text: 'What went wrong' })
  }
  check()
  return line
}

// The Updates card: what is waiting, who may act on it, and what was published.
// The approval button beside the manual: how many steps wait for this
// person's approval; it takes them there.
const approvalsButton = el('button', { type: 'button', class: 'approvals-button', hidden: true, onclick: () => {
  const box = document.getElementById('approvals')
  box?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  document.getElementById('approve')?.focus({ preventScroll: true })
} })
document.querySelector('.top-row')?.insertBefore(approvalsButton, document.querySelector('.top-row .manual'))
const approvals = () => {
  approvalsButton.hidden = !toApprove
  approvalsButton.replaceChildren('Approve ', el('span', { class: 'count' }, String(toApprove)))
  approvalsButton.setAttribute('aria-label', `${toApprove} ${toApprove === 1 ? 'step waits' : 'steps wait'} for your approval`)
}

// "Send for approval now?": after a step is saved, and before leaving with
// steps not sent. leaving: what to do on "Sign out anyway".
const sendOverlay = ({ leaving = null } = {}) => new Promise((done) => {
  const steps = unsent
  const dialog = el('dialog', { class: 'overlay', 'aria-labelledby': 'overlay-title' })
  const note = el('textarea', { rows: '2', id: 'overlay-note', placeholder: 'Anything the approver should know (optional)' })
  const problems = el('ul', { class: 'problems' })
  const close = (value) => { dialog.close(); dialog.remove(); done(value) }
  dialog.append(
    el('h2', { id: 'overlay-title' }, leaving ? 'Send these for approval before you go?' : 'Send for approval now?'),
    el('p', {}, `${steps.length === 1 ? 'This step is' : `These ${steps.length} steps are`} recorded but not yet sent for approval:`),
    el('ul', { class: 'overlay-steps' }, steps.map((e) => el('li', {}, `${longDate(e.answers.date)}: ${types[e.type]?.label ?? e.type}`))),
    el('p', { class: 'meta' }, 'Nothing goes on the site until someone else approves it. You can also send them later, from "Updates to the published site".'),
    el('label', { for: 'overlay-note', class: 'upload-label' }, 'Note for the approver'), note, problems,
    el('div', { class: 'actions' },
      el('button', { type: 'button', onclick: async () => {
        const r = await api('/api/updates/prepare', { by: who.value, note: note.value })
        if (r.problems) { problems.replaceChildren(...r.problems.map((p) => el('li', {}, p))); return }
        close('sent')
      } }, 'Send for approval'),
      el('button', { type: 'button', class: 'secondary', onclick: () => close('later') }, leaving ? 'Stay and keep working' : 'Continue working'),
      leaving ? el('button', { type: 'button', class: 'secondary', onclick: () => close('leave') }, 'Sign out anyway') : ''))
  dialog.addEventListener('cancel', (e) => { e.preventDefault(); close('later') })
  document.body.append(dialog)
  dialog.showModal()
})

// Back to the console after saving: then the overlay, if there is
// something this person could send.
const afterSave = async () => {
  await home()
  if (unsent.length && !openUpdate && await sendOverlay() === 'sent') home()
}

// Leaving with steps not sent: the browser's own check.
window.addEventListener('beforeunload', (e) => { if (unsent.length) { e.preventDefault(); e.returnValue = '' } })

// What the updates card last saw: steps recorded but not sent for approval
// (if this person may send them), and steps waiting for this person's
// approval. The overlay, the approval button and the leaving check use them.
let unsent = []
let toApprove = 0
let openUpdate = false

const updatesCard = async () => {
  const u = await api('/api/updates')
  const me = who.value
  openUpdate = !!u.open
  unsent = !u.open && can(me, 'prepare') ? u.pending : []
  toApprove = u.open && u.approvers.people.some((p) => p.name === me) ? u.open.events.length : 0
  approvals()
  const byId = Object.fromEntries(u.events.map((e) => [e.id, e]))
  // A listed step: its wording on the site, whether it was edited (with the
  // generated original), any warnings, and, in the draft, an editor.
  const step = (e, editable) => {
    const li = el('li', {})
    const show = () => li.replaceChildren(
      el('strong', {}, `${longDate(e.answers.date)}: ${types[e.type]?.label ?? e.type}`),
      el('p', { class: 'wording' }, e.timeline ? e.timeline.text : `What happens next: ${e.listing?.head ?? ''} ${e.listing?.text ?? ''}`),
      el('span', { class: 'meta' }, `Recorded by ${e.by || 'someone'}.`,
        e.corrections?.length ? ` Edited by ${e.corrections.map((c) => c.by).join(', ')}.` : '',
        e.replaces && byId[e.replaces] ? ` Corrects the published step of ${longDate(byId[e.replaces].answers.date)}.` : ''),
      e.edited ? el('details', { class: 'edited' }, el('summary', {}, `Wording edited by ${e.edited.by}`),
        el('p', { class: 'meta' }, 'Generated wording: ', e.edited.original)) : '',
      ...[...(e.warnings ?? []), ...(e.wordingWarnings ?? [])].map((w) => el('div', { class: 'warnings' }, `Please check: ${w}`)),
      editable ? el('div', { class: 'actions' },
        el('button', { type: 'button', class: 'secondary small', onclick: () => form(e.type, { correcting: e }) }, 'Edit this step'),
        e.timeline && can(me, 'wording') ? el('button', { type: 'button', class: 'secondary small', onclick: edit }, 'Edit wording') : '') : '')
    const edit = () => {
      const box = el('textarea', { rows: '3', 'aria-label': 'Wording on the site' })
      box.value = e.timeline.text
      const problems = el('ul', { class: 'problems' })
      const save = async (text) => {
        const r = await api('/api/wording', { eventId: e.id, by: me, text })
        if (r.problems) { problems.replaceChildren(...r.problems.map((p) => el('li', {}, p))); return }
        Object.assign(e, r.event, { wordingWarnings: r.warnings })
        show()
      }
      li.replaceChildren(
        el('strong', {}, `${longDate(e.answers.date)}: ${types[e.type]?.label ?? e.type}`),
        el('p', { class: 'meta' }, 'How this step reads on the site. Keep the facts; change only the wording.'),
        box, problems,
        el('div', { class: 'actions' },
          el('button', { type: 'button', class: 'small', onclick: () => save(box.value) }, 'Save wording'),
          e.edited ? el('button', { type: 'button', class: 'secondary small', onclick: () => save(null) }, 'Use the generated wording') : '',
          el('button', { type: 'button', class: 'secondary small', onclick: show }, 'Cancel')))
      box.focus()
    }
    show()
    return li
  }
  const eventList = (ids, editable = false) => el('ul', { class: 'events' }, ids.map((id) => byId[id]).filter(Boolean).map((e) => step(e, editable)))
  const parts = [el('h2', {}, 'Updates to the published site', help('card:updates'))]

  if (u.open) {
    const o = u.open
    const mine = u.approvers.people.find((p) => p.name === me)
    const mayApprove = !!mine
    const flags = mine?.flags ?? []
    const others = u.approvers.people.map((p) => p.name)
    const comment = el('textarea', { rows: '3', id: 'send-back-comment', placeholder: 'What needs to change?' })
    const problems = el('ul', { class: 'problems' })
    const act = async (path, data, label) => {
      const r = await api(path, { updateId: o.id, by: me, ...data })
      if (r.problems) { problems.replaceChildren(...r.problems.map((p) => el('li', {}, p))); return }
      const recorded = r.update?.status === 'awaiting'
      app.replaceChildren(el('section', { class: 'card' }, el('h2', {}, recorded ? 'Approval recorded' : label),
        r.archive ? el('p', {}, 'The site is updated, and a copy of it as published today is kept in the archive.')
          : r.published ? publishing(r.commit)
          : recorded ? el('p', {}, `Your approval is recorded. The update needs more: ${u.approvers.rule}`)
            : el('p', {}, `${o.preparedBy} will see your comment.`),
        r.archive ? el('p', {}, el('a', { href: '/site/index.html', target: '_blank' }, 'See the published site')) : '',
        el('button', { class: 'secondary', onclick: home }, 'Done')))
    }
    parts.push(el('div', { class: 'update open', id: 'approvals' },
      el('h3', {}, 'Waiting for approval'),
      el('p', {}, `Prepared by ${o.preparedBy}${o.preparedFor ? ` for ${o.preparedFor}` : ''}, ${dateTime(o.preparedAt)}.`),
      (o.approvals ?? []).length ? el('p', { class: 'meta' }, `Approved so far by ${o.approvals.map((a) => a.by).join(', ')}.`) : '',
      o.note ? el('p', { class: 'note' }, o.note) : '',
      eventList(o.events),
      el('p', {}, el('a', { href: '/preview/index.html', target: '_blank' }, 'Preview the site with these changes')),
      mayApprove
        ? el('div', { class: 'decide' },
            flags.length ? el('p', { class: 'warnings' }, flags.includes('emergency') ? 'You are approving as an emergency approver. The record will say so.' : `Your approval will be noted as: ${flags.join(', ')}.`) : '',
            el('div', { class: 'actions' }, el('button', { id: 'approve', onclick: () => act('/api/updates/approve', {}, 'Published') }, 'Approve and publish')),
            el('label', { for: 'send-back-comment', class: 'upload-label' }, 'Or send it back with a comment'), comment,
            el('div', { class: 'actions' }, el('button', { class: 'secondary', onclick: () => act('/api/updates/send-back', { comment: comment.value }, 'Sent back') }, 'Send back')),
            problems)
        : el('p', { class: 'meta' }, me === o.preparedBy || me === o.preparedFor
            ? `${u.approvers.rule} Waiting for ${orList(others)}.`
            : `${me || 'Choose your name above'}: you may not approve this update. ${u.approvers.rule}`)))
  } else if (u.pending.length) {
    const note = el('textarea', { rows: '2', id: 'update-note', placeholder: 'Anything the approver should know (optional)' })
    const problems = el('ul', { class: 'problems' })
    parts.push(el('div', { class: 'update' },
      el('h3', {}, `Ready to publish: ${u.pending.length} recorded ${u.pending.length === 1 ? 'step' : 'steps'}`),
      eventList(u.pending.map((e) => e.id), can(me, 'correct')),
      el('p', {}, el('a', { href: '/preview/index.html', target: '_blank' }, 'Preview the site with these changes')),
      can(me, 'prepare')
        ? el('div', {}, el('label', { for: 'update-note', class: 'upload-label' }, 'Note for the approver'), note,
            el('div', { class: 'actions' }, el('button', { onclick: async () => {
              const r = await api('/api/updates/prepare', { by: me, note: note.value })
              if (r.problems) problems.replaceChildren(...r.problems.map((p) => el('li', {}, p)))
              else home()
            } }, 'Send for approval')), problems)
        : el('p', { class: 'meta' }, `${orList(whoMay('prepare'))} will send these for approval.`)))
  } else {
    parts.push(el('p', { class: 'meta' }, 'Everything recorded has been published.'))
  }

  // The last update was sent back (history is newest first): its comment
  // stands until the steps are sent again. An older one does not.
  const returned = !u.open && u.history[0]?.status === 'returned' ? u.history[0] : null
  if (returned && u.pending.length) parts.push(el('div', { class: 'warnings' }, `Sent back by ${returned.returnedBy}: "${returned.comment}"`))
  if (u.history.some((h) => h.status === 'published')) {
    const done = u.history.filter((h) => h.status === 'published')
    parts.push(el('details', { class: 'published-steps' }, el('summary', {}, `Published updates (${done.length})`),
      el('ul', { class: 'events' }, done.map((h) => el('li', {},
        `${dateTime(h.approvedAt)}: prepared by ${h.preparedBy}, approved by ${(h.approvals ?? [{ by: h.approvedBy }]).map((a) => a.by).join(' and ')}${h.emergency ? ' (emergency approver)' : (h.flags ?? []).length ? ` (${h.flags.join(', ')})` : ''}, ${h.events.length} ${h.events.length === 1 ? 'step' : 'steps'}.`)))))
  }
  // Published steps, newest first, each correctable (a correction is a new
  // step that replaces it once approved).
  const replaced = new Set(u.events.map((e) => e.replaces).filter(Boolean))
  const live = u.events.filter((e) => e.status === 'published' && !replaced.has(e.id)).reverse()
  if (live.length) {
    parts.push(el('details', { class: 'published-steps' }, el('summary', {}, `Published steps (${live.length})`, help('published')),
      el('ul', { class: 'events' }, live.map((e) => el('li', {},
        el('strong', {}, `${longDate(e.answers.date)}: ${types[e.type]?.label ?? e.type}`),
        el('p', { class: 'wording' }, e.timeline ? e.timeline.text : `What happens next: ${e.listing?.head ?? ''} ${e.listing?.text ?? ''}`),
        can(me, 'correct') ? el('div', { class: 'actions' }, el('button', { type: 'button', class: 'secondary small', onclick: () => form(e.type, { correcting: e }) }, 'Correct this step')) : '')))))
  }
  parts.push(el('p', {}, u.published ? el('a', { href: '/site/index.html', target: '_blank' }, 'See the published site') : el('span', { class: 'meta' }, 'Not published yet.')))
  if (HOSTED) parts.push(publishing())
  return el('section', { class: 'card' }, ...parts)
}

// The year's calendar: at the start, "Set up the year" drafts the known
// meetings and votes as announcements; then each item can be given details
// as they become known, or recorded when it happens, with the form filled in.
const calendarCard = async () => {
  const items = await api('/api/calendar')
  const me = who.value
  const operator = can(me, 'prepare')
  const started = items.some((it) => it.announced || it.done)
  const card = el('section', { class: 'card calendar' }, el('h2', {}, "This year's calendar", help('card:calendar')))
  if (!started) {
    const usual = items.filter((it) => it.announce && !it.ifFails)
    const problems = el('ul', { class: 'problems' })
    card.append(
      el('p', {}, `Start the year with what is already known: these meetings and votes, with the dates ${calendarSource ?? 'the calendar'} sets. They become announcements under "What happens next", and go into the next update. Add details (dates, times, places) as each one is set.`),
      el('ul', { class: 'plan' }, usual.map((it) => el('li', {},
        el('label', {}, el('input', { type: 'checkbox', class: 'plan-key', value: it.key, checked: true }), ' ', el('strong', {}, it.label)),
        el('span', { class: 'meta' }, ` ${it.preview.head} ${it.preview.text}`)))),
      el('p', { class: 'meta' }, 'Not included until needed: the steps that follow a failed referendum. They stay in the calendar below, ready to announce.'),
      operator
        ? el('div', { class: 'actions' }, el('button', { onclick: async () => {
            const keys = [...card.querySelectorAll('input.plan-key:checked')].map((c) => c.value)
            const r = await api('/api/calendar/setup', { by: me, keys })
            if (r.problems) problems.replaceChildren(...r.problems.map((p) => el('li', {}, p)))
            else afterSave()
          } }, 'Set up the year'))
        : el('p', { class: 'meta' }, `${orList(whoMay('prepare'))} sets up the year.`),
      problems)
    return card
  }
  const status = (it) => it.done ? `Done: ${longDate(it.done.answers.date)}.`
    : it.announced ? `Announced: ${it.announced.listing?.head ?? ''} ${it.announced.listing?.text ?? ''}`
      : it.ifFails ? 'Only if the referendum fails. Not announced.' : 'Not announced.'
  const details = (it) => form(announcementType(), { plan: it.key,
    prefill: { ...(it.announced?.answers ?? it.announce), date: today } })
  const recordIt = (it) => form(it.record.type, { prefill: { date: today, ...(it.record.kind ? { kind: it.record.kind } : {}) } })
  const row = (it) => el('li', { class: it.done ? 'done' : '' },
    el('strong', {}, it.label),
    el('p', { class: 'wording' }, status(it)),
    !it.done && me ? el('div', { class: 'actions' },
      it.announce ? el('button', { type: 'button', class: 'secondary small', onclick: () => details(it) }, it.announced ? 'Add details' : 'Announce') : '',
      el('button', { type: 'button', class: 'secondary small', onclick: () => recordIt(it) }, 'It happened: record it')) : '')
  const open = items.filter((it) => !it.done), done = items.filter((it) => it.done)
  card.append(
    open.length ? el('ul', { class: 'events plan-status' }, open.map(row)) : el('p', { class: 'meta' }, 'Everything on the calendar has happened.'),
    done.length ? el('details', { class: 'published-steps' }, el('summary', {}, `Done (${done.length})`), el('ul', { class: 'events plan-status' }, done.map(row))) : '')
  return card
}

const home = async () => {
  types = await api('/api/types')
  const { banner, buildError } = await api('/api/events')
  app.replaceChildren(
    buildError ? el('section', { class: 'card error' }, el('h2', {}, 'The preview could not be built'), el('p', {}, buildError)) : '',
    el('section', { class: 'card' },
      el('h2', {}, 'Record an event', help('card:record')),
      el('p', { class: 'meta' }, 'A recorded step goes into the next update; it is published once someone else approves it.'),
      el('div', { class: 'choices' }, Object.entries(types).map(([id, t]) => el('button', { onclick: () => form(id) }, t.label)))),
    await calendarCard(),
    await updatesCard(),
    el('section', { class: 'card' },
      el('h2', {}, 'Banner on the site now', help('card:banner')),
      banner
        ? [el('p', { class: 'banner-text' }, banner.text), el('p', { class: 'meta' }, `Posted by ${banner.by || 'someone'}. The next published update replaces it.`),
            el('button', { class: 'secondary', onclick: async () => { await api('/api/banner/remove', {}); home() } }, 'Remove the banner')]
        : el('p', { class: 'meta' }, 'None.')),
  )
}

// A question's field, marked with its id so show rules can hide it.
const input = (q, type) => {
  const node = field(q, help(`q:${type}.${q.id}`, `q:${q.id}`))
  node.dataset.q = q.id
  return node
}

const hint = (q) => (q.hint ? el('span', { class: 'hint' }, q.hint) : null)

const field = (q, h) => {
  const id = `q-${q.id}`
  if (q.kind === 'choice') {
    return el('fieldset', {}, el('legend', {}, q.label, h),
      q.options.map(([v, label]) => el('label', { class: 'option' }, el('input', { type: 'radio', name: q.id, value: v }), ' ', label)))
  }
  if (q.kind === 'links') {
    const rows = el('div', { class: 'doc-rows' })
    const addRow = () => {
      const n = rows.children.length + 1
      rows.append(el('div', { class: 'doc-row' },
        el('label', {}, el('span', { class: 'sr' }, `Document ${n} title`), el('input', { name: 'doc-title', placeholder: 'Title, e.g. Minutes, June 11, 2025' })),
        el('label', {}, el('span', { class: 'sr' }, `Document ${n} link`), el('input', { name: 'doc-url', type: 'text', inputmode: 'url', placeholder: 'https://…' }))))
    }
    addRow()
    // A document cited before can be chosen instead of typed again.
    const pick = el('select', { class: 'pick-doc', 'aria-label': 'A document already cited', onchange: () => {
      const d = cited[Number(pick.value)]
      pick.value = ''
      if (!d) return
      let row = [...rows.children].find((r) => !r.querySelector('[name=doc-title]').value && !r.querySelector('[name=doc-url]').value)
      if (!row) { addRow(); row = rows.lastElementChild }
      row.querySelector('[name=doc-title]').value = d.title
      row.querySelector('[name=doc-url]').value = d.url
      rows.dispatchEvent(new Event('input', { bubbles: true }))
    } }, el('option', { value: '' }, 'Choose a document already cited…'), cited.map((d, i) => el('option', { value: String(i) }, d.title)))
    // Or upload a file: it is kept with the year and linked from the site.
    const file = el('input', { type: 'file', class: 'sr', id: `${id}-file`, onchange: async () => {
      const f = file.files[0]
      if (!f) return
      const r = await api('/api/documents/upload', { name: f.name, b64: await toBase64(f) })
      file.value = ''
      if (r.problems) { alert(r.problems.join(' ')); return }
      let row = [...rows.children].find((x) => !x.querySelector('[name=doc-url]').value)
      if (!row) { addRow(); row = rows.lastElementChild }
      if (!row.querySelector('[name=doc-title]').value) row.querySelector('[name=doc-title]').value = r.title.replace(/\.[a-z0-9]+$/i, '')
      row.querySelector('[name=doc-url]').value = r.url
      rows.dispatchEvent(new Event('input', { bubbles: true }))
    } })
    return el('fieldset', { class: 'docs' }, el('legend', {}, q.label, q.optional ? el('span', { class: 'optional' }, ' (optional)') : null, h),
      el('p', { class: 'meta' }, 'Links to the posted documents this rests on, or files to upload. They are shown on the site with this step. Minutes and results can be added later, with "Edit this step".'),
      rows,
      el('div', { class: 'actions' }, el('button', { type: 'button', class: 'secondary small add-doc', onclick: addRow }, 'Add another document'),
        el('label', { for: `${id}-file`, class: 'button secondary small' }, 'Upload a file'), file, cited.length ? pick : ''))
  }
  if (q.kind === 'longtext') {
    return el('div', { class: 'field' },
      el('label', { for: id }, q.label, q.optional ? el('span', { class: 'optional' }, ' (optional)') : null, h),
      el('textarea', { id, name: q.id, rows: '5' }))
  }
  const type = { date: 'date', count: 'number', money: 'number', number: 'number' }[q.kind] ?? 'text'
  return el('div', { class: 'field' },
    el('label', { for: id }, q.label, q.optional ? el('span', { class: 'optional' }, ' (optional)') : null, h, hint(q)),
    el('input', { id, name: q.id, type, min: type === 'number' ? '0' : false, step: q.kind === 'money' ? '0.01' : q.kind === 'number' ? 'any' : false, inputmode: q.kind === 'number' ? 'decimal' : type === 'number' ? 'numeric' : false }))
}

const money = (cents) => `${cents < 0 ? '−' : ''}$${(Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const signed = (cents) => (cents > 0 ? '+' : '') + money(cents)

const toBase64 = (file) => new Promise((ok) => {
  const r = new FileReader()
  r.onload = () => ok(String(r.result).split(',')[1])
  r.readAsDataURL(file)
})

// The upload panel: choose a file, confirm the columns, see the checks.
// state.upload = { uploadId, mapping } once a file is read.
const uploadPanel = (state, onChange) => {
  const status = el('div', { class: 'upload-status' })
  const reportBox = el('div', { class: 'report' })
  const fileInput = el('input', { type: 'file', accept: '.csv,.xlsx', id: 'upload-file' })

  const select = (label, key, columns, allowNone) => el('label', { class: 'map' }, label, ' ',
    el('select', { onchange: (e) => { state.upload.mapping[key] = e.target.value === '' ? null : Number(e.target.value); onChange() } },
      allowNone ? el('option', { value: '' }, '(none)') : null,
      columns.map((c) => el('option', { value: c.col, selected: state.upload.mapping[key] === c.col }, c.label))))

  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0]
    if (!file) return
    status.replaceChildren(el('p', { class: 'meta' }, 'Reading…'))
    const r = await api('/api/import/read', { name: file.name, b64: await toBase64(file) })
    if (r.problems) {
      status.replaceChildren(el('ul', { class: 'problems' }, r.problems.map((p) => el('li', {}, p))))
      state.upload = null
      onChange()
      return
    }
    state.upload = { uploadId: r.uploadId, mapping: r.mapping }
    status.replaceChildren(
      el('p', {}, r.remembered ? 'This file is laid out like one used before, so its columns are already chosen.' : 'Check that these are the right columns:'),
      el('div', { class: 'maps' },
        select('Account number', 'account', r.columns),
        select('Description', 'description', r.columns, true),
        select('Amount for this version', 'amount', r.columns)),
      el('details', {}, el('summary', {}, 'Show the top of the file'),
        el('div', { class: 'sample' }, el('table', {}, r.sample.map((row) => el('tr', {}, row.map((v) => el('td', {}, v))))))))
    onChange()
  })

  const showReport = (rep) => {
    if (!rep || rep.problems) { reportBox.replaceChildren(); return }
    const shown = rep.changed.slice(0, 40)
    const note = (c) => (c.kind === 'new' ? ' (new)' : c.kind === 'gone' ? ' (removed)' : '')
    const lower = (s) => s.charAt(0).toLowerCase() + s.slice(1)
    reportBox.replaceChildren(...[
      el('h3', {}, 'What the file says'),
      el('ul', { class: 'facts' },
        el('li', {}, `${rep.rows.length} accounts, adding up to `, el('strong', {}, money(rep.total))),
        rep.printedTotal !== null ? el('li', {}, `The file's own total row: ${money(rep.printedTotal)}`) : null,
        rep.hasPrevious
          ? el('li', {}, `Compared with the ${lower(rep.previousLabel)}: `, el('strong', {}, `${rep.changed.length} accounts changed`), `, net ${signed(rep.net)}`)
          : el('li', {}, 'This is the first version of the year, so there is nothing to compare it with.')),
      shown.length
        ? el('div', { class: 'sample' }, el('table', { class: 'changes' },
            el('tr', {}, ['Account', 'Description', 'Before', 'Now', 'Change'].map((h) => el('th', {}, h))),
            shown.map((c) => el('tr', { class: c.kind },
              el('td', {}, c.account), el('td', {}, c.description + note(c)),
              el('td', { class: 'num' }, money(c.from)), el('td', { class: 'num' }, money(c.to)), el('td', { class: 'num' }, signed(c.change))))))
        : null,
      rep.changed.length > shown.length ? el('p', { class: 'meta' }, `…and ${rep.changed.length - shown.length} more.`) : null,
    ].filter(Boolean))
  }

  const node = el('div', { class: 'upload' },
    el('label', { for: 'upload-file', class: 'upload-label' }, 'The budget spreadsheet (CSV or Excel)', help('upload')), fileInput, status, reportBox)
  return { node, showReport }
}

// The table panel: choose a transcribed table (JSON in the schema, or a
// sheet whose headings carry their kinds, "2026-27 [proposed]"), see what
// it holds and what does not add up. state.upload = { uploadId }.
const tablePanel = (state, onChange) => {
  const status = el('div', { class: 'upload-status' })
  const fileInput = el('input', { type: 'file', accept: '.json,.csv,.xlsx', id: 'table-file' })
  fileInput.addEventListener('change', async () => {
    const file = fileInput.files[0]
    if (!file) return
    status.replaceChildren(el('p', { class: 'meta' }, 'Reading…'))
    const r = await api('/api/import/table', { name: file.name, b64: await toBase64(file) })
    if (r.problems && !r.table) {
      status.replaceChildren(el('ul', { class: 'problems' }, r.problems.map((p) => el('li', {}, p))))
      state.upload = null
      onChange()
      return
    }
    state.upload = { uploadId: r.uploadId, id: r.table.id, title: r.table.title }
    const named = (key, label, hint) => {
      const box = el('input', { type: 'text', id: `table-${key}`, value: r.table[key], oninput: () => { state.upload[key] = box.value.trim(); onChange() } })
      return el('div', { class: 'field' }, el('label', { for: `table-${key}` }, label, hint ? el('span', { class: 'hint' }, hint) : null), box)
    }
    status.replaceChildren(
      named('title', 'Title, as printed'),
      named('id', 'Short name (id)', 'Lowercase words joined by hyphens. To replace a table already on the site, use its id.'),
      el('ul', { class: 'facts' },
        el('li', {}, `${r.table.rows} rows; columns: ${r.table.columns.map((c) => `${c.title}${c.kind ? ` (${c.kind})` : ''}`).join(', ')}`),
        r.findings.length ? el('li', {}, `${r.findings.length} ${r.findings.length === 1 ? 'sum does' : 'sums do'} not add up; see the warnings below. Keep the figures as printed, and say why in a note or a check.`)
          : el('li', {}, 'Every subtotal and total adds up.')))
    onChange()
  })
  const node = el('div', { class: 'upload' },
    el('label', { for: 'table-file', class: 'upload-label' }, 'The transcribed table (JSON, CSV or Excel)', help('upload-table')), fileInput, status)
  return { node, showReport: () => {} }
}

// Form answers; document rows (doc-title, doc-url pairs) become answers.documents.
const answersOf = (f) => {
  const data = new FormData(f)
  const titles = data.getAll('doc-title').map(String), urls = data.getAll('doc-url').map(String)
  const answers = Object.fromEntries([...data.entries()].filter(([k]) => !k.startsWith('doc-')).map(([k, v]) => [k, String(v).trim()]))
  answers.documents = titles.map((title, i) => ({ title: title.trim(), url: (urls[i] ?? '').trim() })).filter((d) => d.title || d.url)
  return answers
}

// Put a recorded step's answers back into its form, to correct them.
const fill = (f, answers) => {
  for (const [k, v] of Object.entries(answers)) {
    if (k === 'documents') continue
    const radio = f.querySelector(`input[type=radio][name="${k}"][value="${CSS.escape(String(v))}"]`)
    if (radio) radio.checked = true
    else if (f.elements[k]) f.elements[k].value = v
  }
  const docs = answers.documents ?? []
  const add = f.querySelector('button.add-doc')
  while (add && f.querySelectorAll('.doc-row').length < docs.length) add.click()
  const rows = f.querySelectorAll('.doc-row')
  docs.forEach((d, i) => { rows[i].querySelector('[name=doc-title]').value = d.title; rows[i].querySelector('[name=doc-url]').value = d.url })
}

// A new step, or (opts.correcting) a correction of a recorded one.
const form = async (type, opts = {}) => {
  cited = await api('/api/documents')
  const t = types[type]
  const fixing = opts.correcting
  const published = fixing?.status === 'published'
  const state = { upload: null }
  const problems = el('ul', { class: 'problems', 'aria-live': 'polite' })
  const warnings = el('ul', { class: 'warnings', 'aria-live': 'polite' })
  const preview = el('p', { class: 'banner-text' })
  const panel = t.upload === 'table' ? tablePanel(state, () => check()) : t.upload ? uploadPanel(state, () => check()) : null
  const f = el('form', { novalidate: true }, panel?.node, t.questions.map((q) => input(q, type)),
    t.noBanner || fixing ? '' : el('div', { class: 'draft' }, el('h3', {}, 'The banner this would post'), preview),
    problems, warnings,
    el('div', { class: 'actions' },
      el('button', { type: 'submit' }, fixing ? (published ? 'Save the correction' : 'Save the changes') : 'Save'),
      el('button', { type: 'button', class: 'secondary', onclick: home }, 'Cancel')))

  // Questions that do not apply are hidden and disabled (so not submitted).
  const applies = (q, a) => Object.entries(q.show ?? {}).every(([id, values]) => values.includes(a[id]))
  const showRules = () => {
    let a = answersOf(f)
    for (const q of t.questions) {
      const node = f.querySelector(`[data-q="${q.id}"]`)
      const on = applies(q, a)
      node.hidden = !on
      for (const c of node.querySelectorAll('input, textarea, select')) c.disabled = !on
      a = answersOf(f)
    }
  }

  let timer
  const check = async () => {
    showRules()
    const answers = answersOf(f)
    const d = await api('/api/check', { type, answers, upload: state.upload, eventId: fixing?.id })
    if (panel && t.upload !== 'table') panel.showReport(state.upload ? await api('/api/import/report', { ...state.upload, expected: answers.expected, date: answers.date, except: fixing ? [fixing.version?.stage].filter(Boolean) : [] }) : null)
    problems.replaceChildren(...(d.problems ?? []).map((p) => el('li', {}, p)))
    warnings.replaceChildren(...(d.warnings ?? []).map((p) => el('li', {}, 'Please check: ', p)))
    preview.textContent = d.banner ?? '(Answer the questions to see it.)'
  }
  f.addEventListener('input', () => { showRules(); clearTimeout(timer); timer = setTimeout(check, 300) })
  f.addEventListener('submit', async (e) => {
    e.preventDefault()
    if (!who.value) { problems.replaceChildren(el('li', {}, 'Please choose your name at the top.')); return }
    const r = fixing
      ? await api('/api/events/correct', { eventId: fixing.id, answers: answersOf(f), by: who.value, upload: state.upload })
      : await api('/api/events', { type, answers: answersOf(f), by: who.value, upload: state.upload, plan: opts.plan })
    if (r.problems) { problems.replaceChildren(...r.problems.map((p) => el('li', {}, p))); return }
    if (fixing) {
      app.replaceChildren(el('section', { class: 'card' }, el('h2', {}, published ? 'Corrected' : 'Changed'),
        el('p', {}, published
          ? 'The correction is in the next update. Once it is approved, it replaces the published step on the site.'
          : 'The step is changed. It goes into the next update as it is now.'),
        el('button', { class: 'secondary', onclick: home }, 'Done')))
      return
    }
    saved(r.event)
  })
  app.replaceChildren(el('section', { class: 'card' },
    el('h2', {}, fixing ? `${published ? 'Correct' : 'Edit'}: ${t.label}` : t.label, help(`type:${type}`)),
    fixing ? el('p', { class: 'note' }, published
      ? 'This step is published. Your correction will be a new step that replaces it once someone approves it. The published site does not change until then.'
      : 'Change what was wrong, or add documents, and save. The earlier answers are kept with the step.') : '',
    fixing && t.upload ? el('p', { class: 'meta' }, 'Choose a new spreadsheet only if the figures were wrong; otherwise the figures saved with this step are kept.') : '',
    f))
  if (fixing) fill(f, fixing.answers)
  else if (opts.prefill) fill(f, opts.prefill)
  else if (f.elements.date) f.elements.date.value = today
  check()
}

const saved = (event) => {
  // Announcements and documents post no banner; they appear with the next
  // approved update.
  if (!event.banner) {
    app.replaceChildren(el('section', { class: 'card' },
      el('h2', {}, 'Saved'),
      el('p', {}, types[event.type]?.kind === 'announcement' ? 'It will appear under "What happens next" with the next approved update.' : 'It will appear on the site with the next approved update.'),
      el('button', { class: 'secondary', onclick: afterSave }, 'Done')))
    return
  }
  app.replaceChildren(el('section', { class: 'card' },
    el('h2', {}, 'Saved'),
    el('p', {}, 'It will appear on the site with the next approved update. Do you want to post this banner now?'),
    el('p', { class: 'banner-text' }, event.banner),
    el('div', { class: 'actions' },
      el('button', { onclick: async (e) => {
        e.target.disabled = true
        e.target.textContent = 'Posting…'
        await api('/api/banner', { eventId: event.id, by: who.value })
        app.replaceChildren(el('section', { class: 'card' }, el('h2', {}, 'Posted'),
          el('p', {}, 'The banner is on the site.'),
          el('p', {}, el('a', { href: '/preview/index.html', target: '_blank' }, 'See it')),
          el('button', { class: 'secondary', onclick: afterSave }, 'Done')))
      } }, 'Post the banner'),
      el('button', { class: 'secondary', onclick: afterSave }, 'Not now'))))
}

// The hosted console signs people in with Google, and the server says who
// they are; "Who are you?" becomes "Signed in as". Locally (and in a local
// test of the hosted one) the person is chosen from the list, as before.
// A recorded demo's panes open with ?demo=KEY (once, then the key leaves
// the address) and ?as=NAME, and act as that person.
const HOSTED = !!document.querySelector('meta[name="ledgible-hosted"]')
const demoKey = new URLSearchParams(location.search).get('demo')
if (HOSTED && demoKey) {
  await track(fetch('/auth/demo', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ key: demoKey }) }))
  const clean = new URL(location.href)
  clean.searchParams.delete('demo')
  history.replaceState(null, '', clean)
}
const auth = HOSTED ? await track(fetch('/auth/config').then((r) => r.json())) : null
const choosing = !!(auth?.local || auth?.demo)
const signedIn = auth && !choosing ? auth.name : null

// The sign-in screen. It never resolves: a successful sign-in reloads the
// page.
const signIn = () => new Promise(() => {
  document.querySelector('.who').hidden = true
  const button = el('div', { class: 'gsi' })
  const msg = el('p', { class: 'problems', role: 'alert' })
  app.replaceChildren(el('section', { class: 'card' }, el('h2', {}, 'Sign in'),
    el('p', {}, 'Sign in with the Google account the site administrator added for you.'), button, msg,
    el('p', { class: 'meta' }, el('a', { href: '/privacy.html' }, 'How the console uses your information'))))
  if (!auth.clientId) { msg.textContent = 'Sign-in is not set up for this console yet.'; return }
  const s = document.createElement('script')
  s.src = 'https://accounts.google.com/gsi/client'
  s.async = true
  s.onload = () => {
    google.accounts.id.initialize({ client_id: auth.clientId, callback: async ({ credential }) => {
      msg.textContent = ''
      msg.textContent = 'Signing you in…'
      const r = await track(fetch('/auth/google', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ credential }) }), { change: true })
      const j = await r.json().catch(() => ({ problems: ['Sign-in failed.'] }))
      if (r.ok) { msg.textContent = 'Signed in. Loading the console…'; location.reload() }
      else msg.textContent = j.problems.join(' ')
    } })
    google.accounts.id.renderButton(button, { theme: 'outline', size: 'large', text: 'signin_with' })
  }
  s.onerror = () => { msg.textContent = 'Google sign-in could not be loaded. Please check your connection and reload.' }
  document.head.append(s)
})
if (HOSTED && !choosing && !signedIn) await signIn()

// Names and what each may do come from the instance's people and workflow.
HELP = await api('/api/help')
;({ people, calendarSource } = await api('/api/people'))
if (signedIn) {
  const me = people.find((p) => p.name === signedIn)
  who.replaceChildren(new Option(signedIn, signedIn))
  who.value = signedIn
  document.querySelector('.who').replaceChildren(
    el('span', {}, 'Signed in as ', el('strong', {}, me?.title ? `${signedIn} (${me.title})` : signedIn)), ' ',
    el('button', { class: 'linkish', onclick: async () => {
      if (unsent.length && !openUpdate && await sendOverlay({ leaving: true }) === 'later') return
      unsent = []
      await track(fetch('/auth/signout', { method: 'POST' }), { change: true })
      location.reload()
    } }, 'Sign out'),
    who)
  who.hidden = true
} else {
  who.replaceChildren(new Option('Choose…', ''), ...people.map((p) => new Option(p.title ? `${p.name} (${p.title})` : p.name, p.name)))
  who.value = AS ?? localStorage.getItem('who') ?? ''
}
document.querySelector('.who').append(help('who'))
// In a demo, the presenter sets "today" beside the name.
const t0 = await api('/api/today')
today = t0.today
if (t0.demo) {
  const box = el('input', { type: 'date', id: 'today', value: today, onchange: async () => {
    if (!box.value) return
    const r = await api('/api/today', { date: box.value })
    if (r.today) { today = r.today; home() }
  } })
  document.querySelector('.controls').append(el('div', { class: 'today' }, el('label', { for: 'today' }, 'Today'), box, help('today')))
}
home()
