// The "you are here" band: the year's steps as a line across the top of
// every page (from RHAM's demo). Data in site.json:
//
//   "band": { "title": "2026–27 Budget", "label": "Budget process",
//             "steps": [{ "date": "2026-01-26", "announced": "2025-12-16",
//                         "label": "Superintendent's proposed budget",
//                         "page": "at-a-glance" }, ...] }
//
// A step shows once it has been announced (from the morning of
// "announced"), and is done from the morning after its date. The newest
// done step is "you are here"; the steps ahead show their expected dates.
// Pure functions; the markup is the band snippet in samples/.

import { esc, shortDate } from './format.js'

// The steps as of a date ("now": the view's date, or today on the current
// site), each with its state: done, here or ahead.
export const bandSteps = (band, now) => {
  const known = (band?.steps ?? []).filter((s) => !s.announced || s.announced <= now)
  const done = known.filter((s) => s.date < now).length
  return known.map((s, i) => ({ ...s, state: i < done - 1 ? 'done' : i === done - 1 ? 'here' : 'ahead' }))
}

// The band's list as HTML. href(page) gives the link to a page from the
// current one; page: the current page's slug.
export const bandHtml = (band, now, href, page) => `<nav class="band-steps" aria-label="${esc(band.label ?? 'Budget process')}">
  <ol>${bandSteps(band, now).map((s) => {
    const label = s.page && s.state !== 'ahead' ? `<a href="${href(s.page)}">${esc(s.label)}</a>` : esc(s.label)
    return `<li class="band-step ${s.state}${s.page === page && s.state !== 'ahead' ? ' this-page' : ''}"${s.state === 'here' ? ' aria-current="step"' : ''}><span class="dot" aria-hidden="true"></span><span class="when">${s.state === 'ahead' ? 'Expected ' : ''}${esc(shortDate(s.date))}</span><span class="what">${label}</span></li>`
  }).join('')}</ol>
</nav>`
