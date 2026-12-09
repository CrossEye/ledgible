#!/usr/bin/env node
// Suggest a theme from a body's own website: its colors, fonts and logo, as
// a starting theme.css (custom properties over Ledgible's neutral look) and
// the logo's address for site.json. A suggestion to look at, not a copy:
// check it in the built site.
//
//   node tools/theme-from-site.mjs <address or saved page> [--out theme.css]
//
// Reads the page and its stylesheets (linked and inline). Colors are
// counted where they are used; near-white, near-black and greys are left
// out. Each color suggested is given with its contrast against white, and
// one too pale for text on white (under 4.5:1, WCAG AA) is said to be.

import { readFile, writeFile } from 'node:fs/promises'
import { isMain } from '../src/node/main.js'

const get = async (where, base) => {
  const url = base ? new URL(where, base).href : where
  if (/^https?:/.test(url)) {
    const r = await fetch(url, { headers: { 'user-agent': 'Ledgible theme helper' } })
    if (!r.ok) throw new Error(`${url}: ${r.status}`)
    return { text: await r.text(), url }
  }
  return { text: await readFile(url.replace(/^file:\/\/\/?/, ''), 'utf8'), url }
}

const hex = (s) => {
  let h = s.toLowerCase()
  if (/^#[0-9a-f]{3}$/.test(h)) h = `#${[...h.slice(1)].map((c) => c + c).join('')}`
  return /^#[0-9a-f]{6}$/.test(h) ? h : null
}
const rgbHex = (r, g, b) => `#${[r, g, b].map((n) => Math.round(Number(n)).toString(16).padStart(2, '0')).join('')}`
const channels = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16))
const luminance = (h) => {
  const [r, g, b] = channels(h).map((v) => { const c = v / 255; return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4 })
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
export const contrast = (a, b) => { const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05) }
// Saturation, to leave out greys.
const saturation = (h) => { const c = channels(h).map((v) => v / 255); const mx = Math.max(...c), mn = Math.min(...c); return mx === 0 ? 0 : (mx - mn) / mx }

// Colors by how often they are used, with greys and near-white or black
// left out.
export const colorsIn = (css) => {
  const counts = new Map()
  for (const m of css.matchAll(/#[0-9a-fA-F]{6}\b|#[0-9a-fA-F]{3}\b|rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)/g)) {
    const h = m[1] ? rgbHex(m[1], m[2], m[3]) : hex(m[0])
    if (!h) continue
    const l = luminance(h)
    if (l > 0.9 || l < 0.01 || saturation(h) < 0.2) continue
    counts.set(h, (counts.get(h) ?? 0) + 1)
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([color, n]) => ({ color, n }))
}

export const fontsIn = (css) => {
  const counts = new Map()
  for (const m of css.matchAll(/font-family\s*:\s*([^;}]+)/gi)) {
    const first = m[1].split(',')[0].trim().replace(/^['"]|['"]$/g, '')
    if (!/^(inherit|initial|var\(|sans-serif|serif|monospace)/i.test(first)) counts.set(first, (counts.get(first) ?? 0) + 1)
  }
  return [...counts].sort((a, b) => b[1] - a[1]).map(([font]) => font)
}

export const logoIn = (html, base) => {
  const imgs = [...html.matchAll(/<img\b[^>]*>/gi)].map((m) => m[0])
  const logo = imgs.find((t) => /logo/i.test(t)) ?? null
  const src = logo?.match(/\ssrc=["']([^"']+)/i)?.[1]
  const icon = html.match(/<link[^>]+rel=["'][^"']*icon[^"']*["'][^>]*>/i)?.[0]?.match(/href=["']([^"']+)/i)?.[1]
  const abs = (u) => (u && base ? new URL(u, base).href : u ?? null)
  return { logo: abs(src), icon: abs(icon) }
}

export const suggestTheme = async (where) => {
  const page = await get(where)
  const links = [...page.text.matchAll(/<link\b[^>]*rel=["']stylesheet["'][^>]*>/gi)].map((m) => m[0].match(/href=["']([^"']+)/i)?.[1]).filter(Boolean)
  const sheets = []
  for (const l of links) {
    if (/fonts\.googleapis|use\.typekit/.test(l)) continue
    try { sheets.push((await get(l, page.url)).text) } catch { /* an unreachable sheet is skipped */ }
  }
  const inline = [...page.text.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/gi)].map((m) => m[1])
  const styleAttrs = [...page.text.matchAll(/\sstyle=["']([^"']+)/gi)].map((m) => m[1])
  const css = [...sheets, ...inline, ...styleAttrs].join('\n')
  const fontLinks = links.filter((l) => /fonts\.googleapis|use\.typekit/.test(l)).map((l) => new URL(l, /^https?:/.test(page.url) ? page.url : 'https://x/').href)
  return { colors: colorsIn(css).slice(0, 6), fonts: fontsIn(css).slice(0, 3), fontLinks, ...logoIn(page.text, /^https?:/.test(page.url) ? page.url : null) }
}

export const themeCss = (t, from) => {
  const [accent, second] = t.colors.map((c) => c.color)
  const note = (c) => (c ? ` /* ${contrast(c, '#ffffff').toFixed(1)}:1 on white${contrast(c, '#ffffff') < 4.5 ? '; too pale for text on white' : ''} */` : '')
  return `/* A theme suggested from ${from} (tools/theme-from-site.mjs).
   Check it in the built site: contrast, the header, the charts. */
:root {
${accent ? `  --accent: ${accent};${note(accent)}\n  --header-bg: ${accent};\n` : ''}${second ? `  --accent-dark: ${second};${note(second)}\n  --footer-bg: ${second};\n` : ''}${t.fonts[0] ? `  --font-body: '${t.fonts[0]}', system-ui, sans-serif;\n` : ''}${t.fonts[1] ? `  --font-head: '${t.fonts[1]}', var(--font-body);\n` : ''}}
${t.fontLinks.length ? `/* Load the fonts in the layout: ${t.fontLinks.join(' ')} */\n` : ''}${t.logo ? `/* Logo: ${t.logo} */\n` : ''}${t.icon ? `/* Icon: ${t.icon} */\n` : ''}`
}

if (isMain(import.meta.url)) {
  const args = process.argv.slice(2)
  const i = args.indexOf('--out')
  const out = i >= 0 ? args.splice(i, 2)[1] : null
  const t = await suggestTheme(args[0])
  const text = themeCss(t, args[0])
  if (out) await writeFile(out, text)
  console.log(text)
  console.log(`Colors by use: ${t.colors.map((c) => `${c.color} (${c.n})`).join(', ') || 'none found'}`)
}
