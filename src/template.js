// Layouts and snippets: HTML with {{name}} and {{a.b}} values and
// [[include name]] snippets. Pure functions.
//
// A value that is a string is escaped; one wrapped with html() is inserted
// as it is. A name with no value stops the build, as an unknown directive
// does. {{name?}} is empty when there is no value.

import { esc } from './format.js'

export const html = (s) => ({ html: String(s) })

const lookup = (vars, path) => path.split('.').reduce((v, k) => (v == null ? undefined : v[k]), vars)

export const fill = (tpl, vars, snippets = {}, seen = []) => tpl
  .replace(/\[\[include ([\w-]+)\]\]/g, (_, name) => {
    if (seen.includes(name)) throw new Error(`snippet ${name} includes itself`)
    if (!(name in snippets)) throw new Error(`no snippet ${name}`)
    return fill(snippets[name], vars, snippets, [...seen, name])
  })
  .replace(/\{\{([\w.-]+)(\?)?\}\}/g, (_, path, optional) => {
    const v = lookup(vars, path)
    if (v == null) {
      if (optional) return ''
      throw new Error(`no value for {{${path}}}`)
    }
    return typeof v === 'object' && 'html' in v ? v.html : esc(v)
  })

// Links in page content are written from the view's root (`process.html`,
// `budget-2026-27.csv`, `2026-01-27/index.html`). Rewrite each relative
// href and src for a page `up` folders below that root, with clean URLs:
// `x.html` becomes `x/` and `x/index.html` becomes `x/`.
export const cleanHref = (href) => href.replace(/(^|\/)index\.html(?=$|[?#])/, '$1').replace(/^([^?#]*?)\.html(?=$|[?#])/, '$1/')

export const relink = (content, up) => content.replace(/\b(href|src)="([^"]*)"/g, (all, attr, v) => {
  if (/^([a-z][a-z0-9+.-]*:|\/|#)/i.test(v)) return all
  const clean = cleanHref(v)
  return `${attr}="${up}${clean}"`.replace(`${attr}=""`, `${attr}="./"`)
})
