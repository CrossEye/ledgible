// The categories configuration: how accounts get their codes, what the
// codes are called, and how each version (variant) of the site groups the
// accounts. It describes a chart of accounts, not a year, so one file
// serves every year. Pure functions; the instance's categories.json (or
// categories.mjs, when a code reader must be a program) is read in
// src/node/.
//
//   {
//     "format": 1,
//     "codes": { "object": { "segment": 1 }, "function": { "segment": 2 } },
//     "names": { "object": { "101": "Teachers' salaries", ... }, ... },
//     "variants": {
//       "main": { "path": "/", "label": "...", "categories": [ ... ] },
//       ...
//     }
//   }
//
// A code reader is one of:
//   { "segment": 2, "separator": "-" }   a piece of the account number
//   { "start": 4, "end": 7 }             characters of the account number
//   { "pattern": "^\\d{3}-(\\d{3})" }    a regular expression's first group
//   (account, description) => code      in a .mjs file
// or "codes" itself may be { "pattern": "..." } with one named group per
// code, or a function returning { code: value, ... }.
//
// A variant:
//   path        where it is built, "/" for the site itself
//   label       what it is called in the categories workbench
//   banner      HTML shown at the top of every page; {{main}} is the same
//               page on the main site (optional)
//   terms       { category, detail }: words for the two tables, e.g.
//               "area" and "function"
//   lineItems   how "Line items" groups its accounts: a code, or "category"
//   categories  [{ id, name, detail, match, accounts }]; detail is a code
//               (subtotal by it) or "lines" (see placement.js for match)
// Pages in content/<page set>-<variant>/ replace that variant's pages of
// the same name.

import { place } from './placement.js'

export const checkCategories = (cfg, file = 'categories') => {
  const fail = (msg) => { throw new Error(`${file}: ${msg}`) }
  if (cfg.format !== 1) fail(`unknown format ${cfg.format} (expected 1)`)
  if (!cfg.variants || !Object.keys(cfg.variants).length) fail('no variants')
  if (!cfg.variants.main) fail('no "main" variant')
  for (const [name, v] of Object.entries(cfg.variants)) {
    const ids = new Set()
    for (const c of v.categories ?? []) {
      if (!c.id || !c.name) fail(`${name}: every category needs an id and a name`)
      if (ids.has(c.id)) fail(`${name}: two categories have the id "${c.id}"`)
      ids.add(c.id)
    }
  }
  return cfg
}

// (account, description) => { code: value }
export const codeReader = (codes = {}) => {
  if (typeof codes === 'function') return codes
  if (typeof codes.pattern === 'string') {
    const re = new RegExp(codes.pattern)
    return (account) => ({ ...(account.match(re)?.groups ?? {}) })
  }
  const one = (spec) => {
    if (typeof spec === 'function') return spec
    if (spec.segment !== undefined) return (a) => a.split(spec.separator ?? '-')[spec.segment]
    if (spec.start !== undefined) return (a) => a.slice(spec.start, spec.end)
    if (spec.pattern) { const re = new RegExp(spec.pattern); return (a) => a.match(re)?.[1] }
    throw new Error(`unknown code reader ${JSON.stringify(spec)}`)
  }
  const readers = Object.entries(codes).map(([k, spec]) => [k, one(spec)])
  return (account, description) => Object.fromEntries(readers.map(([k, f]) => [k, f(account, description)]))
}

// A code's name, or "Object 999" when there is none.
export const codeName = (cfg, kind, code) => cfg.names?.[kind]?.[code] ?? `${kind[0].toUpperCase()}${kind.slice(1)} ${code}`

// The variant's categories with the accounts each holds, for the given
// accounts. Anything not placed exactly once stops the build.
export const resolve = (cfg, variant, accounts, descriptions = {}) => {
  const v = cfg.variants[variant]
  if (!v) throw new Error(`no categories variant "${variant}"`)
  const read = codeReader(cfg.codes)
  const coded = accounts.map((account) => ({ account, codes: read(account, descriptions[account]) }))
  const { placement, unplaced, ties, twice } = place(v.categories, coded)
  const problems = [
    ...unplaced.map((a) => `${a} is in no category`),
    ...ties.map((t) => `${t.account} matches ${t.categories.join(' and ')} equally`),
    ...twice.map((t) => `${t.account} is listed in both ${t.categories.join(' and ')}`),
  ]
  if (problems.length) throw new Error(`categories (${variant}): ${problems.join('; ')}`)
  const codesOf = Object.fromEntries(coded.map((x) => [x.account, x.codes]))
  return {
    ...v,
    name: variant,
    codesOf,
    categories: v.categories.map((c) => ({ ...c, accounts: accounts.filter((a) => placement[a] === c.id) })),
  }
}

// How deep a variant's folder is: "/" is 0, "by-function/" is 1.
export const variantDepth = (v) => (v.path ?? '/').split('/').filter(Boolean).length
