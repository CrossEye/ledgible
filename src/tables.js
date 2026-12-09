// HTML tables for budget figures. Pure functions.

import { signed } from './format.js'

export const num = (v, cls = '') => `<td class="num ${cls}">${v}</td>`
export const changeCell = (cents) => num(cents ? signed(cents) : '&ndash;')

// Color marks the kind of number, by column: k-prior for earlier adopted
// budgets, k-year for this year's steps, k-change for changes. `kinds` has
// one entry per column (null for none); rows whose cells span columns
// (group headings) are left alone.
export const colorize = (html, kinds) => html.replace(/<tr\b([^>]*)>([\s\S]*?)<\/tr>/g, (row, attrs, cells) => {
  if (/colspan/.test(cells)) return row
  let i = 0
  const out = cells.replace(/<(th|td)\b([^>]*)>/g, (tag, name, rest) => {
    const k = kinds[i++]
    if (!k || /\bk-(prior|year|change)\b/.test(rest)) return tag
    return /class="/.test(rest) ? `<${name}${rest.replace(/class="/, `class="${k} `)}>` : `<${name}${rest} class="${k}">`
  })
  return `<tr${attrs}>${out}</tr>`
})

export const table = ({ caption, head, rows, cls = '', kinds = [] }) => colorize(`
<div class="table-wrap"><table class="${cls}">
<caption>${caption}</caption>
<thead><tr>${head.map((h, i) => `<th scope="col"${i ? ' class="num"' : ''}>${h}</th>`).join('')}</tr></thead>
${rows}
</table></div>
`, kinds)
