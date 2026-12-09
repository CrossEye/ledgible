// Which category each account belongs to. No imports: the categories
// workbench inlines this file, so the page and the build place accounts
// the same way.
//
// A category places accounts two ways:
//   match:    rules, each naming codes the account must have, e.g.
//             { "function": "1200" } or
//             { "function": "1000", "object": { "from": "200", "to": "299" } }.
//             A value is a code, a { from, to } range, or a list of either.
//   accounts: account numbers placed by hand. These always win.
// Otherwise the most specific matching rule wins (the one naming more
// codes), so the order of categories is only the order they are shown in.
// A tie between categories, or an account no rule matches, is reported.

// Numeric codes compare as numbers; others as text.
const cmp = (a, b) => (/^\d+$/.test(a) && /^\d+$/.test(b) ? Number(a) - Number(b) : a < b ? -1 : a > b ? 1 : 0)

export const valueMatches = (code, want) => {
  if (code === undefined || code === null) return false
  if (Array.isArray(want)) return want.some((w) => valueMatches(code, w))
  if (want && typeof want === 'object') return cmp(code, String(want.from)) >= 0 && cmp(code, String(want.to)) <= 0
  return code === String(want)
}

export const ruleMatches = (rule, codes) => Object.entries(rule).every(([k, want]) => valueMatches(codes[k], want))

export const specificity = (rule) => Object.keys(rule).length

// accounts: [{ account, codes }]. Returns the category id of each placed
// account, the accounts nothing places, ties, and accounts placed by hand
// in two categories.
export const place = (categories, accounts) => {
  const byHand = new Map()
  const twice = []
  for (const c of categories) {
    for (const a of c.accounts ?? []) {
      if (byHand.has(a) && byHand.get(a) !== c.id) twice.push({ account: a, categories: [byHand.get(a), c.id] })
      byHand.set(a, c.id)
    }
  }
  const placement = {}
  const unplaced = []
  const ties = []
  for (const { account, codes } of accounts) {
    if (byHand.has(account)) { placement[account] = byHand.get(account); continue }
    let best = 0
    let winners = new Set()
    for (const c of categories) {
      for (const rule of c.match ?? []) {
        if (!ruleMatches(rule, codes)) continue
        const s = specificity(rule)
        if (s > best) { best = s; winners = new Set([c.id]) } else if (s === best) winners.add(c.id)
      }
    }
    if (winners.size === 1) placement[account] = [...winners][0]
    else if (winners.size === 0) unplaced.push(account)
    else ties.push({ account, categories: [...winners] })
  }
  return { placement, unplaced, ties, twice }
}

// The accounts each category must list by hand so that its rules plus
// these give `placement`: those its rules alone would not put there.
export const handPlaced = (categories, accounts, placement) => {
  const byRules = place(categories.map((c) => ({ ...c, accounts: [] })), accounts).placement
  return Object.fromEntries(categories.map((c) => [c.id,
    accounts.map((a) => a.account).filter((a) => placement[a] === c.id && byRules[a] !== c.id).sort()]))
}

// JSON as people would write it: anything that fits on one line within
// `width` columns stays on one line; a long list of plain values fills
// lines, several to a line; the rest is indented two spaces.
export const compactJson = (value, width = 100) => {
  const scalar = (v) => v === null || typeof v !== 'object'
  const flat = (v) => (scalar(v) ? JSON.stringify(v)
    : Array.isArray(v) ? `[${v.map(flat).join(', ')}]`
      : Object.keys(v).length ? `{ ${Object.entries(v).map(([k, x]) => `${JSON.stringify(k)}: ${flat(x)}`).join(', ')} }` : '{}')
  const go = (v, indent, lead) => {
    const one = flat(v)
    if (scalar(v) || lead + one.length <= width) return one
    const inner = `${indent}  `
    if (Array.isArray(v) && v.every(scalar)) {
      const lines = []
      for (const item of v.map((x) => JSON.stringify(x))) {
        const last = lines.at(-1)
        if (last !== undefined && inner.length + last.length + item.length + 2 <= width) lines[lines.length - 1] = `${last}, ${item}`
        else lines.push(item)
      }
      return `[\n${lines.map((l) => inner + l).join(',\n')}\n${indent}]`
    }
    if (Array.isArray(v)) return `[\n${v.map((x) => inner + go(x, inner, inner.length)).join(',\n')}\n${indent}]`
    const entry = ([k, x]) => { const key = `${inner}${JSON.stringify(k)}: `; return key + go(x, inner, key.length) }
    return `{\n${Object.entries(v).map(entry).join(',\n')}\n${indent}}`
  }
  return go(value, '', 0)
}
