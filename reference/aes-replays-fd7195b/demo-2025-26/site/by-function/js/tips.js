// Hover and focus tips for chart bars: any element with data-tip-value.
// The value leads; the label follows. Text goes in with textContent only.
(() => {
  const tip = document.createElement('div')
  tip.className = 'tip'
  tip.setAttribute('role', 'tooltip')
  tip.hidden = true
  const value = document.createElement('strong')
  const label = document.createElement('span')
  tip.append(value, label)
  document.addEventListener('DOMContentLoaded', () => document.body.append(tip))

  const show = (el, x, y) => {
    value.textContent = el.dataset.tipValue
    label.textContent = el.dataset.tipLabel
    tip.hidden = false
    const r = tip.getBoundingClientRect()
    const left = Math.min(x + 14, window.innerWidth - r.width - 8)
    const top = y - r.height - 12 < 0 ? y + 18 : y - r.height - 12
    tip.style.left = `${Math.max(8, left)}px`
    tip.style.top = `${top}px`
  }
  const hide = () => { tip.hidden = true }
  const target = (e) => e.target.closest?.('[data-tip-value]')

  document.addEventListener('pointermove', (e) => {
    const el = target(e)
    if (el) show(el, e.clientX, e.clientY)
    else hide()
  })
  document.addEventListener('focusin', (e) => {
    const el = target(e)
    if (!el) return
    const r = el.getBoundingClientRect()
    show(el, r.left + r.width / 2, r.top)
  })
  document.addEventListener('focusout', hide)
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') hide() })
})()
