// The components-and-stages workbench: components.json (the parts of the
// budget voted on separately) and, in events.json, the kinds of version or
// step each type records (their names on the site, their wording, and the
// role a page can call them by).

const K = () => files['components.json'] ?? { components: [] }
const E = () => files['events.json']
// The event types that have kinds of step: versions (spreadsheets) and
// amounts set for every part at once.
const stageTypes = () => Object.entries(E()?.types ?? {}).filter(([, t]) => t.use === 'version' || t.use === 'amounts')
const ROLES = [['', '(none)'], ['request', 'request: the figure the headline also compares with']]

const partsSection = () => `<section><h2>What is voted on separately</h2>
<p class="meta">One part for a single budget; two or more when parts are voted on separately (operating and capital; town and schools). A step can carry an amount for each part; the ids are used in pages ({{total:latest@id}}).</p>
<table><thead><tr><th>Id</th><th>Name</th><th>Short name</th><th></th></tr></thead><tbody>
${K().components.map((c, i) => `<tr><td><code>${esc(c.id)}</code></td><td><input type="text" data-part="${i}" data-f="name" value="${esc(c.name)}"></td><td><input type="text" data-part="${i}" data-f="short" value="${esc(c.short ?? '')}"></td><td><button class="secondary small" data-remove-part="${i}"${K().components.length > 1 ? '' : ' disabled'}>Remove</button></td></tr>`).join('')}
</tbody></table>
<div class="row"><input type="text" id="new-part" placeholder="new-part-id" style="width: 12rem"><button class="secondary small" id="add-part">Add a part</button></div></section>`

const kindCard = (typeId, kid, k) => `<div class="card">
  <div class="row"><code>${esc(kid)}</code> <input type="text" data-type="${esc(typeId)}" data-kind="${esc(kid)}" data-f="option" value="${esc(k.option ?? '')}" style="flex: 1" title="How the console offers it">
    <button class="secondary small" data-type="${esc(typeId)}" data-remove-kind="${esc(kid)}">Remove</button></div>
  <div class="row">On the site: <input type="text" data-type="${esc(typeId)}" data-kind="${esc(kid)}" data-f="short" value="${esc(k.short ?? '')}" style="width: 10rem" title="Short name, before the date">
    <span class="meta">${esc(k.short ?? '')}, March 4</span>
    <input type="text" data-type="${esc(typeId)}" data-kind="${esc(kid)}" data-f="label" value="${esc(k.label ?? '')}" style="flex: 1" title="Full name"></div>
  <div class="row">Banner <input type="text" data-type="${esc(typeId)}" data-kind="${esc(kid)}" data-f="banner" value="${esc(k.banner ?? '')}" style="flex: 1"></div>
  <div class="row">Timeline <input type="text" data-type="${esc(typeId)}" data-kind="${esc(kid)}" data-f="timeline" value="${esc(k.timeline ?? '')}" style="flex: 1"></div>
  <div class="row">Role <select data-type="${esc(typeId)}" data-kind="${esc(kid)}" data-f="role">${ROLES.map(([v, l]) => `<option value="${v}"${(k.role ?? '') === v ? ' selected' : ''}>${esc(l)}</option>`).join('')}</select>
    ${k.role ? `named as <input type="text" data-type="${esc(typeId)}" data-kind="${esc(kid)}" data-f="keyLabel" value="${esc(k.keyLabel ?? '')}" style="width: 16rem">` : ''}
    <label class="check"><input type="checkbox" data-type="${esc(typeId)}" data-kind="${esc(kid)}" data-f="repeats"${k.repeats ? ' checked' : ''}> may happen more than once</label>
    <label class="check"><input type="checkbox" data-type="${esc(typeId)}" data-kind="${esc(kid)}" data-f="checkAmount"${k.checkAmount ? ' checked' : ''}> check against the amount set</label></div>
  <p class="meta">Saved as the stage <code>${esc(k.repeats || E().types[typeId].use === 'amounts' ? `${kid}-2027-03-04` : kid)}</code> for a step on March 4, 2027.</p>
</div>`

const kindsSection = () => stageTypes().map(([id, t]) => `<section><h2>${esc(t.label)} <span class="meta">(${esc(id)}, ${esc(t.use)})</span></h2>
<p class="meta">Wording: {total} is the total${t.use === 'amounts' ? ', {parts} each part\'s amount, {date} the date' : ''}. ${t.use === 'version' ? 'The banner is put in its sentence: ' + esc(t.banner ?? '') : ''}</p>
${Object.entries(t.kinds ?? {}).map(([kid, k]) => kindCard(id, kid, k)).join('')}
<div class="row"><input type="text" id="new-kind-${esc(id)}" placeholder="new-kind-id" style="width: 12rem"><button class="secondary small" data-add-kind="${esc(id)}">Add a kind</button></div></section>`).join('') || '<section><p class="meta">No event type in events.json records versions or steps with kinds.</p></section>'

const draw = () => {
  app.innerHTML = partsSection() + kindsSection()
  showStatus()
}

const slug = (s) => s.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
app.addEventListener('change', (e) => {
  const t = e.target, d = t.dataset
  if (d.part !== undefined) return change((f) => { f['components.json'].components[d.part][d.f] = t.value })
  if (d.kind) {
    return change((f) => {
      const k = f['events.json'].types[d.type].kinds[d.kind]
      if (t.type === 'checkbox') { if (t.checked) k[d.f] = true; else delete k[d.f] } else if (t.value.trim()) k[d.f] = t.value.trim(); else delete k[d.f]
      if (!k.role) delete k.keyLabel
    })
  }
})
app.addEventListener('click', (e) => {
  const t = e.target.closest('button')
  if (!t) return
  const d = t.dataset
  if (t.id === 'add-part') {
    const id = slug(document.getElementById('new-part').value)
    if (id && !K().components.some((c) => c.id === id)) change((f) => { f['components.json'] ??= { components: [] }; f['components.json'].components.push({ id, name: id, short: id }) })
  }
  if (d.removePart !== undefined) change((f) => f['components.json'].components.splice(Number(d.removePart), 1))
  if (d.addKind) {
    const id = slug(document.getElementById(`new-kind-${d.addKind}`).value)
    if (id && !E().types[d.addKind].kinds?.[id]) change((f) => { (f['events.json'].types[d.addKind].kinds ??= {})[id] = { option: id, short: id, label: id, banner: '', timeline: '' } })
  }
  if (d.removeKind) change((f) => { delete f['events.json'].types[d.type].kinds[d.removeKind] })
})
