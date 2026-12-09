// Importing a budget version from a spreadsheet: guess which columns hold
// the account, the description and the amount; pull out one amount per
// account; check it; compare it with the previous version. Pure functions on
// a grid (an array of rows, each an array of cell values); reading files is
// in node/read-grid.js.
//
// Which cells are account numbers is the ledger's business: isAccount
// (from year.js's accountTest) is given the trimmed cell text. Without one,
// any single word with a digit in it counts.

const ANY_CODE = (s) => /^[\w.-]*\d[\w.-]*$/.test(s)
const TOTAL_ROW = /\b(final|grand|fund)\s+total\b|^\s*total\s+budget\b/i

const text = (v) => (v === null || v === undefined ? '' : String(v).trim())

// Dollars to cents. Accepts 1,234.56  $1,234  (3,000.00)  164.13-  -  blank.
export const toCents = (v) => {
  if (typeof v === 'number') return Math.round(v * 100)
  let s = text(v).replace(/[$\s,]/g, '')
  if (s === '' || s === '-' || s === '–') return 0
  let sign = 1
  if (/^\(.*\)$/.test(s)) { sign = -1; s = s.slice(1, -1) }
  if (/-$/.test(s)) { sign = -1; s = s.slice(0, -1) }
  if (/^-/.test(s)) { sign = -sign; s = s.slice(1) }
  if (!/^\d+(\.\d+)?$/.test(s)) return null
  return sign * Math.round(Number(s) * 100)
}

const isAccountRow = (row, col, isAccount) => !!text(row[col]) && isAccount(text(row[col]))

// Guess the mapping. Returns { header, account, description, amounts:
// [{ col, label }], amount } with column indexes; amount is the suggested
// amount column (the rightmost one with a number on nearly every account
// row). null if no column looks like account numbers.
export const guessMapping = (grid, isAccount = ANY_CODE) => {
  const width = Math.max(0, ...grid.map((r) => r.length))
  const accountHits = Array.from({ length: width }, (_, c) => grid.filter((r) => isAccountRow(r, c, isAccount)).length)
  const best = Math.max(0, ...accountHits)
  if (best < 3) return null
  const account = accountHits.indexOf(best)
  // Judge columns on account rows that carry some figure; a report's
  // category headings (account number and name only) would skew the counts.
  const rows = grid.filter((r) => isAccountRow(r, account, isAccount) && r.some((v, c) => c !== account && (typeof v === 'number' || /\d/.test(text(v)))))
  const firstData = grid.findIndex((r) => isAccountRow(r, account, isAccount))
  // The header is the last non-empty row above the first account row.
  let header = -1
  for (let i = firstData - 1; i >= 0; i--) if (grid[i].some((v) => text(v))) { header = i; break }
  const label = (c) => (header >= 0 ? text(grid[header][c]) : '') || `Column ${c + 1}`
  const numericShare = (c) => rows.filter((r) => text(r[c]) !== '' && toCents(r[c]) !== null && !/%/.test(text(r[c]))).length / rows.length
  const textShare = (c) => rows.filter((r) => text(r[c]) && toCents(r[c]) === null).length / rows.length
  const cols = Array.from({ length: width }, (_, c) => c).filter((c) => c !== account)
  const description = cols.filter((c) => textShare(c) > 0.8).sort((a, b) => Math.abs(a - account) - Math.abs(b - account))[0] ?? null
  const amounts = cols.filter((c) => c !== description && numericShare(c) >= 0.75).map((col) => ({ col, label: label(col) }))
  // Prefer the rightmost column whose heading names a budget figure (a report
  // may end with Expended, Balance, Transfers); else the rightmost number.
  const named = amounts.filter((a) => /budget|adopted|recommended|approved|proposed|request/i.test(a.label))
  return { header, account, description, amounts, amount: (named.at(-1) ?? amounts.at(-1))?.col ?? null }
}

// One amount per account, using a mapping. Rows that are not account rows
// are skipped, except a row labeled as the final total, whose amount is
// returned as printedTotal. A ledger whose report has several "grand
// total" rows (expenditures and revenues) names its own (totalRow, a
// pattern).
export const extract = (grid, { account, description, amount }, isAccount = ANY_CODE, totalRow = TOTAL_ROW) => {
  const rows = []
  const problems = []
  const seen = new Map()
  let printedTotal = null
  grid.forEach((r, i) => {
    if (!isAccountRow(r, account, isAccount)) {
      if (r.some((v) => totalRow.test(text(v)))) {
        const cents = toCents(r[amount])
        if (cents !== null && cents !== 0) printedTotal = cents
      }
      return
    }
    const acct = text(r[account])
    // An account-numbered row with no amount is a heading (a report's
    // category line), not an account budgeted at zero.
    if (text(r[amount]) === '') return
    const cents = toCents(r[amount])
    if (cents === null) { problems.push(`Row ${i + 1} (${acct}): "${text(r[amount])}" is not an amount.`); return }
    if (seen.has(acct)) { problems.push(`Account ${acct} appears twice (rows ${seen.get(acct) + 1} and ${i + 1}).`); return }
    seen.set(acct, i)
    rows.push({ account: acct, description: description === null ? '' : text(r[description]), cents })
  })
  return { rows, problems, printedTotal }
}

// Compare with the previous version ({ account: cents }). Accounts missing
// from either side count as zero there.
export const compare = (rows, previous = {}) => {
  const now = Object.fromEntries(rows.map((r) => [r.account, r.cents]))
  const accounts = [...new Set([...Object.keys(previous), ...Object.keys(now)])].sort()
  const changed = []
  for (const a of accounts) {
    const from = previous[a] ?? 0, to = now[a] ?? 0
    if (from !== to) changed.push({ account: a, from, to, change: to - from, kind: !(a in previous) ? 'new' : !(a in now) ? 'gone' : 'changed' })
  }
  const total = rows.reduce((s, r) => s + r.cents, 0)
  const previousTotal = Object.values(previous).reduce((s, v) => s + v, 0)
  return { total, previousTotal, net: total - previousTotal, changed }
}

// Everything the console shows before anything is saved.
export const report = (grid, mapping, previous, expectedCents, isAccount, totalRow) => {
  const { rows, problems, printedTotal } = extract(grid, mapping, isAccount, totalRow)
  const cmp = compare(rows, previous)
  const checks = [...problems]
  if (!rows.length) checks.push('No account rows were found with this mapping.')
  if (printedTotal !== null && printedTotal !== cmp.total) checks.push(`The accounts add up to ${fmt(cmp.total)}, but the file's total row says ${fmt(printedTotal)}.`)
  if (expectedCents != null && expectedCents !== cmp.total) checks.push(`The accounts add up to ${fmt(cmp.total)}, not the ${fmt(expectedCents)} you expected.`)
  return { rows, printedTotal, ...cmp, checks }
}

export const fmt = (cents) => `${cents < 0 ? '−' : ''}$${(Math.abs(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
