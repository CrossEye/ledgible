AES Reference Build
===================

The AES budget site as built from `Andover/aes/comms-demo` at commit
`fd7195b` (Dec. 8, 2026), kept unchanged as the target for Phase 1: an AES
instance built from configuration must match `site/` page for page, apart
from the move to clean folder URLs.

It was built with `today` set to `2026-12-08`, since the "upcoming" list
depends on the build date, so any comparison must build with the same date.
Both category variants are included (`main` at the root, `by-function` in
its folder), as `npm run build` makes them. It matches comms-demo's own
`dist/` file for file, except that the build never writes
`BudgetCategories.html` (the categories workbench, made by
`tools/categories.mjs`).
