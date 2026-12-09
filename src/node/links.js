// Check every relative link in a built site: each href and src must name a
// file, or a folder with an index.html. Links that leave the site
// (http:, mailto:, ...) and same-page anchors are not checked.

import { access, readdir, readFile, stat } from 'node:fs/promises'
import { dirname, join, relative, sep } from 'node:path'

const exists = (p) => access(p).then(() => true, () => false)

export const brokenLinks = async (dir) => {
  const files = (await readdir(dir, { recursive: true, withFileTypes: true }))
    .filter((d) => d.isFile() && d.name.endsWith('.html'))
    .map((d) => join(d.parentPath ?? d.path, d.name))
  const broken = []
  const known = new Map()
  for (const f of files) {
    const text = await readFile(f, 'utf8')
    for (const [, v] of text.matchAll(/\b(?:href|src)="([^"]*)"/g)) {
      if (/^([a-z][a-z0-9+.-]*:|\/\/|#)/i.test(v)) continue
      const path = decodeURI(v.replace(/&amp;/g, '&').split(/[?#]/)[0])
      const target = join(dirname(f), path)
      if (!known.has(target)) {
        const s = await stat(target).catch(() => null)
        known.set(target, !!s && (s.isFile() || (await exists(join(target, 'index.html')))))
      }
      if (!known.get(target)) broken.push({ page: relative(dir, f).split(sep).join('/'), href: v })
    }
  }
  return broken
}
