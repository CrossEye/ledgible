import { test } from 'node:test'
import assert from 'node:assert/strict'
import { colorsIn, contrast, fontsIn, logoIn, themeCss } from '../tools/theme-from-site.mjs'

test('colors by use, greys left out; fonts; the logo', () => {
  const css = 'body{color:#333;background:#fff} a{color:#152c53} .b{background:#152c53;border-color:#fec244} h1{font-family:"Roboto",sans-serif} p{font-family:Barlow, system-ui}'
  assert.deepEqual(colorsIn(css).map((c) => c.color), ['#152c53', '#fec244'])
  assert.deepEqual(fontsIn(css), ['Roboto', 'Barlow'])
  assert.deepEqual(logoIn('<header><img src="/img/logo.png" alt="District"></header><link rel="icon" href="/favicon.ico">', 'https://x.org/a/'),
    { logo: 'https://x.org/img/logo.png', icon: 'https://x.org/favicon.ico' })
  assert.ok(contrast('#152c53', '#ffffff') > 12)
  const t = themeCss({ colors: [{ color: '#fec244' }], fonts: [], fontLinks: [], logo: null, icon: null }, 'x')
  assert.match(t, /--accent: #fec244; \/\* 1\.\d:1 on white; too pale for text on white \*\//)
})
