// Formatting shared by every page: HTML escaping, money in cents, percents
// and dates. Pure functions.

export const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

export const MINUS = '−'

export const dollars = (cents) => {
  const d = Math.round(cents / 100)
  return `${d < 0 ? MINUS : ''}$${Math.abs(d).toLocaleString('en-US')}`
}

export const signed = (cents) => (Math.round(cents / 100) > 0 ? '+' : '') + dollars(cents)

export const percent = (from, to) => {
  if (!from) return to ? 'new' : '0.0%'
  const p = ((to - from) / from) * 100
  return `${p > 0 ? '+' : p < 0 ? MINUS : ''}${Math.abs(p).toFixed(1)}%`
}

export const longDate = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' })

export const shortDate = (iso) => new Date(`${iso}T12:00:00`).toLocaleDateString('en-US', { month: 'long', day: 'numeric' })

// "2026-27" as printed: "2026–27".
export const yearLabel = (year) => String(year).replace('-', '–')
