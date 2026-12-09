// The page language: Markdown with front matter, date blocks, flag blocks,
// one-line directives and inline figures. Pure functions.
//
//   [[from D]] ... [[end]]          shown from the morning of D on
//   [[until D]] ... [[end]]         shown before the morning of D
//   [[between D1 D2]] ... [[end]]   from D1, before D2
//   [[when flag]] ... [[end]]       shown when the flag is true
//   [[unless flag]] ... [[end]]     shown when it is false
//   [[name args]]                   a directive, alone on its line
//   {{total:STAGE}} {{change:STAGE}} {{pct:STAGE}} {{compare:STAGE}}
//   {{total:STAGE@COMPONENT}} (and the others)   one component's figure
//   {{status:COMPONENT}}            "passed on June 16, 2026"
//   {{derived:NAME}} {{derived:NAME.FIELD}}   a derived figure (derived.js)
//   {{fact:NAME}}                   a fact of the year as known that morning
//   {{year}} {{baseyear}}           and any other registered variable
// Blocks do not nest. An unknown directive or stage stops the build, which
// is how a figure not yet known stops it.

import { marked } from 'marked'
import { derivedText, factValue } from './derived.js'
import { DIRECTIVES, FLAGS, figure, statusText, VARS } from './directives.js'

export const frontMatter = (text) => {
  const m = text.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n([\s\S]*)$/)
  if (!m) return { meta: {}, body: text }
  const meta = Object.fromEntries(m[1].split(/\r?\n/).map((l) => l.match(/^(\w+):\s*(.*)$/)).filter(Boolean).map((x) => [x[1], x[2].replace(/^"(.*)"$/, '$1')]))
  return { meta, body: m[2] }
}

export const dated = (body, at) => body.replace(
  /^\[\[(from|until|between) ([\d-]+)(?: ([\d-]+))?\]\][ \t]*\r?\n([\s\S]*?)^\[\[end\]\][ \t]*(?:\r?\n|$)/gm,
  (_, kind, a, b, text) => {
    const show = kind === 'from' ? at >= a : kind === 'until' ? at < a : at >= a && at < b
    return show ? text : ''
  })

export const conditional = (body, flags) => body.replace(
  /^\[\[(when|unless) ([\w-]+)\]\][ \t]*\r?\n([\s\S]*?)^\[\[end\]\][ \t]*(?:\r?\n|$)/gm,
  (_, kind, flag, text) => {
    if (!(flag in flags)) throw new Error(`unknown flag ${flag}`)
    return (kind === 'when') === !!flags[flag] ? text : ''
  })

// The registries an instance sees: the built-in ones with its own on top.
export const registries = (extra = {}) => ({
  directives: { ...DIRECTIVES, ...(extra.directives ?? {}) },
  flags: { ...FLAGS, ...(extra.flags ?? {}) },
  vars: { ...VARS, ...(extra.vars ?? {}) },
})

// A page body as HTML, for the view whose context is `ctx`, on date `at`.
// A directive's arguments: words, and name=value or name="a value" options.
// The directive gets the words in order, then the options as one object
// (only when there are any).
export const parseArgs = (text) => {
  const words = [], options = {}
  for (const m of text.matchAll(/(\w+)="([^"]*)"|(\w+)=(\S+)|(\S+)/g)) {
    if (m[1]) options[m[1]] = m[2]
    else if (m[3]) options[m[3]] = m[4]
    else words.push(m[5])
  }
  return Object.keys(options).length ? [...words, options] : words
}

export const renderBody = (body, ctx, at, reg = registries()) => {
  const flags = Object.fromEntries(Object.entries(reg.flags).map(([k, f]) => [k, () => f(ctx)]))
  const lazy = new Proxy(flags, { get: (t, k) => (typeof k === 'string' && t[k] ? t[k]() : undefined), has: (t, k) => k in t })
  const filled = conditional(dated(body, at), lazy)
    .replace(/^\[\[(\w+)([^\]]*)\]\]\s*$/gm, (_, name, args) => {
      const d = reg.directives[name]
      if (!d) throw new Error(`unknown directive ${name}`)
      return `\n${d(ctx, ...parseArgs(args.trim())).trim()}\n`
    })
    .replace(/\{\{(total|change|pct|compare):([\w@-]+)\}\}/g, (_, kind, id) => figure(ctx, kind, id))
    .replace(/\{\{status:([\w-]+)\}\}/g, (_, id) => statusText(ctx, id))
    .replace(/\{\{derived:([\w.-]+)\}\}/g, (_, ref) => derivedText(ctx, ref))
    .replace(/\{\{fact:([\w-]+)\}\}/g, (_, name) => String(factValue(ctx.y, name)))
    .replace(/\{\{(\w+)\}\}/g, (all, name) => (reg.vars[name] ? reg.vars[name](ctx) : all))
  // A table written in Markdown scrolls on its own on a narrow screen,
  // rather than the page (directive tables have their own wrappers).
  return marked.parse(filled).replace(/<table>([\s\S]*?)<\/table>/g, '<div class="md-scroll"><table class="md-table">$1</table></div>')
}
