// Horizontal bar charts as inline SVG, one figure per call.
//
// Colors follow the kind of number, as in the tables: k-prior (earlier
// adopted budgets), k-year (this year's steps), k-change (changes). Palette
// checked with the dataviz validator: #3a6ea5, #b07a1e pass all checks;
// #5a5652 is the neutral for change and never shares a chart with them.
//
// Marks follow the dataviz specs: bars <= 24px thick (20 here), 4px rounded
// data end and square at the baseline, a 2px gap between bars that touch,
// a hairline baseline, values at the bar ends, and a hover/focus tip on
// every bar (assets/js/tips.js). Every chart names the table that holds the
// same figures.

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const BAR = 20
const GAP = 2
const GROUP_GAP = 16
const W = 760
const VALUE_ROOM = 170
const R = 4

// A bar from the baseline x0, w wide, rounded only at the data end.
export const barPath = (x0, y, w, h = BAR) => {
  if (w <= 0) return ''
  const r = Math.min(R, w, h / 2)
  return `M${x0},${y}h${w - r}a${r},${r} 0 0 1 ${r},${r}v${h - 2 * r}a${r},${r} 0 0 1 ${-r},${r}h${-(w - r)}z`
}

// groups: [{ label, bars: [{ value, kind, text, tip }] }]; value >= 0.
// legend: [[kind, label], ...] for two or more kinds; omitted for one.
export const hbars = ({ id, title, note, groups, legend = [], labelWidth = 230 }) => {
  const x0 = labelWidth
  const plot = W - x0 - VALUE_ROOM
  const max = Math.max(...groups.flatMap((g) => g.bars.map((b) => b.value)), 1)
  let y = 0
  const parts = []
  for (const g of groups) {
    const h = g.bars.length * BAR + (g.bars.length - 1) * GAP
    parts.push(`<text class="lab" x="${x0 - 10}" y="${y + h / 2}" dy="0.35em" text-anchor="end">${esc(g.label)}</text>`)
    g.bars.forEach((b, i) => {
      const by = y + i * (BAR + GAP)
      const w = (b.value / max) * plot
      parts.push(`<g class="bar" tabindex="0" role="img" aria-label="${esc(`${g.label}: ${b.text}`)}" data-tip-value="${esc(b.text)}" data-tip-label="${esc(b.tipLabel ?? g.label)}">
  <rect class="hit" x="0" y="${by - GAP / 2}" width="${W}" height="${BAR + GAP}"/>
  <path class="mark ${b.kind}" d="${barPath(x0, by, w)}"/>
  <text class="val" x="${x0 + w + 8}" y="${by + BAR / 2}" dy="0.35em">${esc(b.text)}</text>
</g>`)
    })
    y += h + GROUP_GAP
  }
  const H = y - GROUP_GAP
  const legendHtml = legend.length > 1
    ? `<ul class="legend">${legend.map(([k, l]) => `<li><span class="swatch ${k}"></span>${esc(l)}</li>`).join('')}</ul>`
    : ''
  return `<figure class="chart" id="${id}">
<figcaption><span class="c-title">${esc(title)}</span>${note ? `<span class="c-note">${note}</span>` : ''}</figcaption>
${legendHtml}
<svg viewBox="0 0 ${W} ${H + 2}" role="group" aria-label="${esc(title)}">
${parts.join('\n')}
<line class="base" x1="${x0}" x2="${x0}" y1="0" y2="${H}"/>
</svg>
</figure>`
}

