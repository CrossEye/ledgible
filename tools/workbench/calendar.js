// The calendar workbench: calendar.json's items, each with its date rule,
// citation and what records it, and the dates they give in any year. Uses
// calendar.js (inlined above): ruleDate, planYear.

const C = () => files['calendar.json']
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const view = { year: (() => { const d = new Date(); const y = d.getMonth() >= 6 ? d.getFullYear() + 1 : d.getFullYear(); return `${y}-${String(y + 1).slice(2)}` })() }

// The kind of a date rule, for the form.
const kindOf = (w) => (!w || typeof w !== 'object' ? 'none' : w.after ? 'after' : w.weekday ? 'weekday' : (w.days ?? 0) !== 0 ? 'before' : 'date')
const ruleWords = (w, labels) => {
  if (!w || typeof w !== 'object') return 'no date'
  const days = w.days ?? 0
  const shift = (b) => (days === 0 ? b : `${Math.abs(days)} ${Math.abs(days) === 1 ? 'day' : 'days'} ${days < 0 ? 'before' : 'after'} ${b}`)
  if (w.after) return shift(labels[w.after] ?? w.after)
  if (w.weekday) return shift(`the ${['', 'first', 'second', 'third', 'fourth', 'fifth'][w.nth ?? 1]} ${w.weekday} in ${MONTHS[w.month - 1]}`)
  return shift(`${MONTHS[w.month - 1]} ${w.day}`)
}

const options = (all, chosen) => all.map(([v, l]) => `<option value="${esc(v)}"${String(chosen) === String(v) ? ' selected' : ''}>${esc(l)}</option>`).join('')

const itemCard = (it, i, labels, dates) => {
  const a = it.announce ?? null
  const w = a?.when
  const k = a ? (typeof w === 'object' ? kindOf(w) : 'none') : 'none'
  const ruleForm = {
    none: '',
    date: `on <select data-i="${i}" data-w="month">${options(MONTHS.map((m, x) => [x + 1, m]), w?.month)}</select> <input type="number" min="1" max="31" data-i="${i}" data-w="day" value="${w?.day ?? 1}" style="width: 4rem">`,
    before: `<input type="number" data-i="${i}" data-w="days" value="${w?.days ?? 0}" style="width: 5rem"> days from <select data-i="${i}" data-w="month">${options(MONTHS.map((m, x) => [x + 1, m]), w?.month)}</select> <input type="number" min="1" max="31" data-i="${i}" data-w="day" value="${w?.day ?? 1}" style="width: 4rem"> <span class="meta">(negative: before)</span>`,
    weekday: `the <select data-i="${i}" data-w="nth">${options([[1, 'first'], [2, 'second'], [3, 'third'], [4, 'fourth']], w?.nth ?? 1)}</select> <select data-i="${i}" data-w="weekday">${options(WEEKDAYS.map((d) => [d, d]), w?.weekday)}</select> in <select data-i="${i}" data-w="month">${options(MONTHS.map((m, x) => [x + 1, m]), w?.month)}</select>, plus <input type="number" data-i="${i}" data-w="days" value="${w?.days ?? 0}" style="width: 4rem"> days`,
    after: `<input type="number" data-i="${i}" data-w="days" value="${w?.days ?? 0}" style="width: 5rem"> days after <select data-i="${i}" data-w="after">${options(C().items.filter((x) => x.key !== it.key).map((x) => [x.key, x.label]), w?.after)}</select>`,
  }[k]
  return `<div class="card">
  <div class="row"><input type="text" data-i="${i}" data-f="label" value="${esc(it.label)}" style="flex: 1"> <code>${esc(it.key)}</code>
    <button class="secondary small" data-up="${i}"${i ? '' : ' disabled'}>Up</button><button class="secondary small" data-remove="${i}">Remove</button></div>
  <div class="row">Announced as: <select data-i="${i}" data-f="timing">${options([['none', 'not announced ahead'], ['later', 'to be scheduled'], ['by', 'by a deadline'], ['on', 'on a date']], a ? a.timing : 'none')}</select>
    ${a && a.timing !== 'later' ? `<select data-i="${i}" data-f="rule">${options([['date', 'a fixed date'], ['before', 'days from a date'], ['weekday', 'a weekday of a month'], ['after', 'days after another item']], k === 'none' ? 'date' : k)}</select> ${ruleForm}` : ''}</div>
  ${a ? `<div class="row">What: <input type="text" data-i="${i}" data-f="what" value="${esc(a.what ?? '')}" style="width: 9rem"> Purpose: <input type="text" data-i="${i}" data-f="purpose" value="${esc(a.purpose ?? '')}" style="flex: 1"></div>` : ''}
  <div class="row">Recorded by a step of type <input type="text" data-i="${i}" data-f="type" value="${esc(it.record?.type ?? '')}" style="width: 9rem">
    kind <input type="text" data-i="${i}" data-f="kind" value="${esc(it.record?.kind ?? '')}" style="width: 8rem">
    turn <input type="number" min="1" data-i="${i}" data-f="nth" value="${it.record?.nth ?? 1}" style="width: 4rem">
    Section <input type="text" data-i="${i}" data-f="section" value="${esc(it.section ?? '')}" style="width: 6rem">
    <label class="check"><input type="checkbox" data-i="${i}" data-f="ifFails"${it.ifFails ? ' checked' : ''}> only if a vote fails</label></div>
  <p class="meta">${a ? `${esc(a.timing === 'later' ? 'To be scheduled' : `${a.timing === 'by' ? 'By' : 'On'} ${ruleWords(w, labels)}`)}` : 'Not announced ahead'}${dates[it.key] ? `: <strong>${esc(dates[it.key])}</strong> in ${esc(view.year)}` : ''}</p>
</div>`
}

const draw = () => {
  const cfg = C()
  const labels = Object.fromEntries(cfg.items.map((x) => [x.key, x.label.replace(/^The /, 'the ')]))
  let dates = {}, problem = ''
  try {
    dates = Object.fromEntries(planYear(cfg, view.year).filter((x) => x.announce?.when).map((x) => [x.key, new Date(`${x.announce.when}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' })]))
  } catch (e) { problem = e.message }
  app.innerHTML = `<section><h2>The citation</h2>
<p class="meta">How each item's section is cited; {section} is the section.</p>
<div class="row">Title <input type="text" id="c-title" value="${esc(cfg.citation?.title ?? '')}" style="flex: 1"></div>
<div class="row">Link <input type="text" id="c-url" value="${esc(cfg.citation?.url ?? '')}" style="flex: 1"></div>
<div class="row">The rules come from <input type="text" id="c-source" value="${esc(cfg.source ?? '')}" style="width: 16rem"> <span class="meta">("the Town Charter")</span></div></section>
<section><h2>The year's items</h2>
<div class="row">Show the dates for the budget year <input type="text" id="year" value="${esc(view.year)}" style="width: 6rem"></div>
${problem ? `<p class="problems">${esc(problem)}</p>` : ''}
${cfg.items.map((it, i) => itemCard(it, i, labels, dates)).join('')}
<div class="row"><input type="text" id="new-key" placeholder="new-item-key" style="width: 12rem"><button class="secondary small" id="add">Add an item</button></div></section>`
  showStatus()
}

const item = (f, i) => f['calendar.json'].items[i]
app.addEventListener('change', (e) => {
  const t = e.target, d = t.dataset
  if (t.id === 'year') { view.year = t.value.trim(); return draw() }
  if (t.id === 'c-title' || t.id === 'c-url') return change((f) => { f['calendar.json'].citation = { ...(f['calendar.json'].citation ?? {}), [t.id === 'c-title' ? 'title' : 'url']: t.value } })
  if (t.id === 'c-source') return change((f) => { f['calendar.json'].source = t.value })
  if (d.w) {
    return change((f) => {
      const w = { ...(item(f, d.i).announce.when ?? {}) }
      w[d.w] = ['month', 'day', 'days', 'nth'].includes(d.w) ? Number(t.value) : t.value
      if (w.days === 0) delete w.days
      item(f, d.i).announce.when = w
    })
  }
  if (!d.f) return
  return change((f) => {
    const it = item(f, d.i)
    if (d.f === 'label') it.label = t.value
    if (d.f === 'timing') {
      if (t.value === 'none') it.announce = null
      else it.announce = { ...(it.announce ?? { what: 'other' }), timing: t.value, ...(t.value === 'later' ? { when: undefined } : { when: it.announce?.when ?? { month: 1, day: 1 } }) }
    }
    if (d.f === 'rule') it.announce.when = { date: { month: 1, day: 1 }, before: { month: 6, day: 30, days: -1 }, weekday: { month: 5, weekday: 'Monday', nth: 1 }, after: { after: f['calendar.json'].items[0].key, days: 7 } }[t.value]
    if (d.f === 'what' || d.f === 'purpose') { if (t.value.trim()) it.announce[d.f] = t.value.trim(); else delete it.announce[d.f] }
    if (['type', 'kind', 'nth'].includes(d.f)) {
      it.record = { ...(it.record ?? {}), [d.f]: d.f === 'nth' ? Number(t.value) : t.value.trim() }
      if (!it.record.kind) delete it.record.kind
      if (it.record.nth === 1) delete it.record.nth
    }
    if (d.f === 'section') { if (t.value.trim()) it.section = t.value.trim(); else delete it.section }
    if (d.f === 'ifFails') { if (t.checked) it.ifFails = true; else delete it.ifFails }
  })
})
app.addEventListener('click', (e) => {
  const t = e.target.closest('button')
  if (!t) return
  if (t.id === 'add') {
    const key = document.getElementById('new-key').value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    if (key && !C().items.some((x) => x.key === key)) change((f) => f['calendar.json'].items.push({ key, label: key, announce: null, record: { type: '' } }))
  }
  if (t.dataset.remove !== undefined) change((f) => f['calendar.json'].items.splice(Number(t.dataset.remove), 1))
  if (t.dataset.up !== undefined) change((f) => { const l = f['calendar.json'].items; const i = Number(t.dataset.up); [l[i - 1], l[i]] = [l[i], l[i - 1]] })
})
