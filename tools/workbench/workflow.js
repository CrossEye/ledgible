// The workflow designer: people.json and workflow.json, with the approval
// rule in plain words and a tester. Uses workflow.js (inlined above):
// describe, ruleFor, approversFor, may, isAbsent.

const ACTIONS = [['record', 'Record steps'], ['prepare', 'Send updates for approval'], ['wording', 'Edit wording'], ['correct', 'Correct steps'], ['banner', 'Post banners']]
const P = () => files['people.json']
const W = () => files['workflow.json']
const roleIds = () => Object.keys(W().roles ?? {})
const list = (v) => (Array.isArray(v) ? v : v === undefined ? [] : [v])
const names = () => P().people.map((p) => p.name)

// The tester's choices (not saved): who prepared, the date, who is away.
const test = { by: '', date: new Date().toISOString().slice(0, 10), away: [] }

// An approval rule the form can show: alternatives, each a set of roles or
// people, a count, and optionally "only when ... is absent" and a flag.
const simple = (rule) => {
  const alts = rule?.anyOf ?? (rule ? [rule] : [])
  return alts.every((a) => !a.anyOf && !a.allOf) ? alts : null
}

const checks = (all, chosen, onToggle, label = (x) => x) => all.map((x) => `<label class="check"><input type="checkbox" data-toggle="${esc(onToggle)}" value="${esc(x)}"${chosen.includes(x) ? ' checked' : ''}> ${esc(label(x))}</label>`).join('')

const peopleSection = () => `<section><h2>People</h2>
<p class="meta">Everyone who uses the console, and their roles. In the hosted console, each person signs in.</p>
<table><thead><tr><th>Name</th><th>Title</th><th>Roles</th><th></th></tr></thead><tbody>
${P().people.map((p, i) => `<tr>
  <td><input type="text" data-person="${i}" data-field="name" value="${esc(p.name)}"></td>
  <td><input type="text" data-person="${i}" data-field="title" value="${esc(p.title ?? '')}"></td>
  <td>${roleIds().map((r) => `<label class="check"><input type="checkbox" data-person="${i}" data-role="${esc(r)}"${p.roles.includes(r) ? ' checked' : ''}> ${esc(r)}</label>`).join('')}</td>
  <td><button class="secondary small" data-remove-person="${i}">Remove</button></td>
</tr>`).join('')}
</tbody></table>
<div class="row"><button class="secondary small" id="add-person">Add a person</button></div></section>`

const rolesSection = () => `<section><h2>Roles</h2>
<p class="meta">How each role is named in plain words ("the Superintendent", "a principal").</p>
<table><tbody>${roleIds().map((r) => `<tr><td><code>${esc(r)}</code></td><td><input type="text" data-role-name="${esc(r)}" value="${esc(W().roles[r])}"></td><td><button class="secondary small" data-remove-role="${esc(r)}">Remove</button></td></tr>`).join('')}</tbody></table>
<div class="row"><input type="text" id="new-role" placeholder="new-role-id" style="width: 14rem"><button class="secondary small" id="add-role">Add a role</button></div></section>`

const actionsSection = () => `<section><h2>Who may act</h2>
<table><thead><tr><th>Action</th><th>Who</th><th>May be delegated</th></tr></thead><tbody>
${ACTIONS.map(([a, label]) => {
  const rule = W().actions?.[a]
  const anyone = rule === 'anyone'
  return `<tr><td>${esc(label)}</td><td><label class="check"><input type="checkbox" data-anyone="${a}"${anyone ? ' checked' : ''}> anyone listed</label>${anyone ? '' : roleIds().map((r) => `<label class="check"><input type="checkbox" data-action="${a}" data-role="${esc(r)}"${list(rule?.roles).includes(r) ? ' checked' : ''}> ${esc(r)}</label>`).join('')}</td>
  <td><input type="checkbox" data-delegable="${a}"${(W().delegable ?? []).includes(a) ? ' checked' : ''}></td></tr>`
}).join('')}
</tbody></table>
<p class="meta">Approval is never delegated, and no one approves an update they prepared.</p></section>`

const approvalSection = () => {
  const alts = simple(W().approval?.default)
  const form = alts ? alts.map((a, i) => `<div class="card">
    <div class="row"><strong>${i === 0 ? 'Approved by' : 'Or, by'}</strong>
      <select data-alt="${i}" data-field="kind"><option value="role"${a.people ? '' : ' selected'}>roles</option><option value="people"${a.people ? ' selected' : ''}>named people</option></select>
      any <input type="number" min="1" data-alt="${i}" data-field="count" value="${a.count ?? 1}" style="width: 4rem"> of:</div>
    <div class="row">${a.people ? checks(names(), a.people, `alt-people-${i}`) : checks(roleIds(), list(a.role), `alt-role-${i}`)}</div>
    <div class="row">Only when this is absent:
      <select data-alt="${i}" data-field="absent"><option value="">(always)</option>${[...roleIds(), ...names()].map((x) => `<option${a.when?.absent === x ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select>
      Note it on the record as: <input type="text" data-alt="${i}" data-field="flag" value="${esc(a.flag ?? '')}" placeholder="(nothing)" style="width: 10rem">
      <button class="secondary small" data-remove-alt="${i}">Remove</button></div>
  </div>`).join('') + '<div class="row"><button class="secondary small" id="add-alt">Add an alternative</button></div>'
    : '<p class="warn">This rule has nested parts the form cannot show; edit it as text below.</p>'
  return `<section><h2>What an update needs</h2>
${form}
<h3>In plain words</h3>
<p class="words">${esc(describe(W(), ruleFor(W())))}</p>
<details><summary>The rule as text (for nested rules, and rules by kind of step)</summary>
<p class="meta">The "approval" part of workflow.json. Changes here replace the form above.</p>
<textarea id="rule-text" rows="10" style="width: 100%; font: 13px monospace">${esc(JSON.stringify(W().approval, null, 2))}</textarea>
<div class="row"><button class="secondary small" id="apply-rule">Use this text</button><span class="problems" id="rule-problem"></span></div></details></section>`
}

const periodsSection = () => `<section><h2>Absences and delegations</h2>
<h3>Absences</h3>
<table><thead><tr><th>Who (a person or a role)</th><th>From</th><th>Until</th><th></th></tr></thead><tbody>
${(P().absences ?? []).map((a, i) => `<tr><td><select data-absence="${i}" data-field="who">${[...names(), ...roleIds()].map((x) => `<option${a.who === x ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></td>
  <td><input type="date" data-absence="${i}" data-field="start" value="${esc(a.start ?? '')}"></td><td><input type="date" data-absence="${i}" data-field="end" value="${esc(a.end ?? '')}"></td>
  <td><button class="secondary small" data-remove-absence="${i}">Remove</button></td></tr>`).join('')}
</tbody></table><div class="row"><button class="secondary small" id="add-absence">Add an absence</button></div>
<h3>Delegations</h3>
<table><thead><tr><th>By</th><th>To</th><th>Actions</th><th>From</th><th>Until</th><th></th></tr></thead><tbody>
${(P().delegations ?? []).map((d, i) => `<tr><td><select data-delegation="${i}" data-field="by">${names().map((x) => `<option${d.by === x ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></td>
  <td><select data-delegation="${i}" data-field="to">${names().map((x) => `<option${d.to === x ? ' selected' : ''}>${esc(x)}</option>`).join('')}</select></td>
  <td>${checks((W().delegable ?? []), d.actions ?? [], `del-actions-${i}`)}</td>
  <td><input type="date" data-delegation="${i}" data-field="start" value="${esc(d.start ?? '')}"></td><td><input type="date" data-delegation="${i}" data-field="end" value="${esc(d.end ?? '')}"></td>
  <td><button class="secondary small" data-remove-delegation="${i}">Remove</button></td></tr>`).join('')}
</tbody></table><div class="row"><button class="secondary small" id="add-delegation"${(W().delegable ?? []).length ? '' : ' disabled title="No action may be delegated (see Who may act)"'}>Add a delegation</button></div></section>`

const testerSection = () => {
  const people = { ...P(), absences: [...(P().absences ?? []), ...test.away.map((who) => ({ who, start: test.date, end: test.date }))] }
  const prep = test.by ? may(W(), people, test.by, 'prepare', test.date) : null
  const update = { status: 'awaiting', preparedBy: test.by, preparedFor: prep?.for, approvals: [] }
  // Those away that day are not offered, though the rule would allow them.
  const who = test.by && prep?.ok ? approversFor(people, update, ruleFor(W()), test.date).filter((w) => !test.away.includes(w.name)) : []
  return `<section><h2>Try it</h2>
<div class="row">Prepared by <select id="t-by"><option value="">(choose)</option>${names().map((n) => `<option${n === test.by ? ' selected' : ''}>${esc(n)}</option>`).join('')}</select>
  on <input type="date" id="t-date" value="${esc(test.date)}"></div>
<div class="row">Away that day: ${checks(names(), test.away, 't-away')}</div>
${!test.by ? '<p class="meta">Choose who prepared the update.</p>'
    : !prep.ok ? `<p class="problems">${esc(prep.reason)}</p>`
      : `<p>${esc(test.by)} may prepare it${prep.for ? ` (for ${esc(prep.for)})` : ''}. ${who.length ? 'It can be approved by:' : '<span class="problems">No one can approve it.</span>'}</p>
<ul>${who.map((w) => `<li>${esc(w.name)}${w.flags.length ? ` <span class="meta">(noted as ${esc(w.flags.join(', '))})</span>` : ''}</li>`).join('')}</ul>`}
</section>`
}

const draw = () => {
  app.innerHTML = approvalSection() + testerSection() + peopleSection() + rolesSection() + actionsSection() + periodsSection()
  showStatus()
}

// ---------- editing ----------

const setRule = (fn) => change((f) => {
  const alts = simple(f['workflow.json'].approval?.default) ?? []
  fn(alts)
  f['workflow.json'].approval = { ...(f['workflow.json'].approval ?? {}), default: alts.length === 1 ? alts[0] : { anyOf: alts } }
})
const toggle = (arr, v, on) => (on ? [...new Set([...arr, v])] : arr.filter((x) => x !== v))

app.addEventListener('change', (e) => {
  const t = e.target, d = t.dataset
  if (t.id === 't-by') { test.by = t.value; return draw() }
  if (t.id === 't-date') { test.date = t.value; return draw() }
  if (d.toggle === 't-away') { test.away = toggle(test.away, t.value, t.checked); return draw() }
  if (d.person !== undefined && d.role) return change((f) => { const p = f['people.json'].people[d.person]; p.roles = toggle(p.roles, d.role, t.checked) })
  if (d.person !== undefined) return change((f) => { f['people.json'].people[d.person][d.field] = t.value })
  if (d.roleName) return change((f) => { f['workflow.json'].roles[d.roleName] = t.value })
  if (d.anyone) return change((f) => { f['workflow.json'].actions[d.anyone] = t.checked ? 'anyone' : { roles: [] } })
  if (d.action) return change((f) => { const a = f['workflow.json'].actions[d.action]; const roles = toggle(list(a?.roles), d.role, t.checked); f['workflow.json'].actions[d.action] = { roles } })
  if (d.delegable) return change((f) => { f['workflow.json'].delegable = toggle(f['workflow.json'].delegable ?? [], d.delegable, t.checked) })
  if (d.alt !== undefined) {
    return setRule((alts) => {
      const a = alts[d.alt]
      if (d.field === 'kind') { if (t.value === 'people') { delete a.role; a.people = [] } else { delete a.people; a.role = [] } }
      if (d.field === 'count') { if (Number(t.value) > 1) a.count = Number(t.value); else delete a.count }
      if (d.field === 'absent') { if (t.value) a.when = { absent: t.value }; else delete a.when }
      if (d.field === 'flag') { if (t.value.trim()) a.flag = t.value.trim(); else delete a.flag }
    })
  }
  const m = (d.toggle ?? '').match(/^alt-(role|people)-(\d+)$/)
  if (m) return setRule((alts) => { const a = alts[m[2]]; const k = m[1] === 'role' ? 'role' : 'people'; a[k] = toggle(list(a[k]), t.value, t.checked); if (k === 'role' && a.role.length === 1) a.role = a.role[0] })
  const dm = (d.toggle ?? '').match(/^del-actions-(\d+)$/)
  if (dm) return change((f) => { const x = f['people.json'].delegations[dm[1]]; x.actions = toggle(x.actions ?? [], t.value, t.checked) })
  if (d.absence !== undefined) return change((f) => { f['people.json'].absences[d.absence][d.field] = t.value })
  if (d.delegation !== undefined) return change((f) => { f['people.json'].delegations[d.delegation][d.field] = t.value })
})

app.addEventListener('click', (e) => {
  const t = e.target.closest('button')
  if (!t) return
  const d = t.dataset
  if (t.id === 'add-person') return change((f) => f['people.json'].people.push({ name: '[New person]', title: '', roles: [] }))
  if (d.removePerson !== undefined) return change((f) => f['people.json'].people.splice(Number(d.removePerson), 1))
  if (t.id === 'add-role') {
    const id = document.getElementById('new-role').value.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    if (id && !roleIds().includes(id)) change((f) => { f['workflow.json'].roles[id] = id })
    return
  }
  if (d.removeRole) return change((f) => { delete f['workflow.json'].roles[d.removeRole]; for (const p of f['people.json'].people) p.roles = p.roles.filter((r) => r !== d.removeRole) })
  if (t.id === 'add-alt') return setRule((alts) => alts.push({ role: [] }))
  if (d.removeAlt !== undefined) return setRule((alts) => alts.splice(Number(d.removeAlt), 1))
  if (t.id === 'add-absence') return change((f) => { (f['people.json'].absences ??= []).push({ who: names()[0], start: test.date, end: test.date }) })
  if (d.removeAbsence !== undefined) return change((f) => f['people.json'].absences.splice(Number(d.removeAbsence), 1))
  if (t.id === 'add-delegation') return change((f) => { (f['people.json'].delegations ??= []).push({ by: names()[0], to: names()[1] ?? names()[0], actions: [], start: test.date, end: test.date }) })
  if (d.removeDelegation !== undefined) return change((f) => f['people.json'].delegations.splice(Number(d.removeDelegation), 1))
  if (t.id === 'apply-rule') {
    try {
      const rule = JSON.parse(document.getElementById('rule-text').value)
      if (!rule.default) throw new Error('the rule needs a "default"')
      describe(W(), rule.default)
      change((f) => { f['workflow.json'].approval = rule })
    } catch (err) { document.getElementById('rule-problem').textContent = `Not used: ${err.message}` }
  }
})
