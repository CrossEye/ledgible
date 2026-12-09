<img src="brand/ledgible.svg" width="96" height="96" alt="">

Ledgible
========

Ledgible (ledger + legible) makes public budget sites: a static site that
carries a budget year's whole history (each version of the budget, each
meeting and vote, the documents behind them, and what the site said on each
date), and a console with which the people responsible keep it current, under
an approval workflow they configure.

It is configuration-driven. An instance (a school, a regional district, a
town) is a folder of configuration and content with no framework code in it:
who the body is, how its accounts are read and grouped, what is voted on
separately, its calendar, its people and approval rules, its event wording,
and its pages.



What it does
------------

  - **The site.** Pages in Markdown with a small page language: text that
    depends on the date (`[[from 2026-05-07]] ... [[end]]`), tables and charts
    by directive (`[[stages]]`, `[[changes approved final]]`,
    `[[table book#object-summary]]`), and figures in the text
    (`{{total:latest}}`, `{{pct:latest}}`). A figure not yet known stops the
    build. Every update is kept as a dated snapshot; a snapshot shows only
    what was known that morning.

  - **The console.** Record a step (a new version from a spreadsheet, a vote,
    a meeting, an announcement, a transcribed table, a document); the console
    checks it and writes the site's wording from the answers. Nothing reaches
    the public site until the update is approved under the instance's rules.

  - **Approval workflows.** Roles, counts ("any two of the principals"),
    alternatives ("when the superintendent is away"), delegation that never
    extends to approval, and rules by kind of update, stated in plain words.

  - **Tables and checks.** Transcribed tables with a schema and a validator;
    sums that do not add up are listed, never fixed. A public checks ledger
    shows each reconciliation. Every table downloads as Excel and CSV.

  - **Components and derived figures.** Budgets voted in parts (operating
    and capital; town and schools), levies apportioned among member towns,
    and the mill rate.



Instances
---------

| Instance        | Body                                         |
| --------------- | -------------------------------------------- |
| `aes`           | Andover Elementary School                    |
| `rham`          | Regional School District 8 (RHAM)            |
| `andover-town`  | Town of Andover, Connecticut                 |

Each is its own repository beside this one, using the framework through
`"ledgible": "file:../ledgible"` until the repositories are published.



Using it
--------

```sh
npm test                                              # the framework's tests
node src/node/build.js <instance> [--out dist]        # build an instance's site
node src/node/console.js <instance> [--open]          # the console, on a practice copy
node tools/replay.mjs <instance> <script>             # replay a year through the console
node tools/compare-sites.mjs <reference> <built>      # compare two builds, page for page
node tools/check-tables.mjs <instance>                # table sums not yet accounted for
node tools/compare-figures.mjs <reference> <built>    # every figure of one site on another
node tools/check-static.mjs <built site>              # links, accessibility, narrow screens
node tools/merge-versions.mjs <folder>                # dated page versions into one page
node tools/new-instance.mjs <folder> --name ... --year 2027-28   # a starter instance
node tools/workbench.mjs <instance> workflow|calendar|components  # edit configuration
node tools/validate-tables.mjs <file.json>            # check transcribed tables
node tools/theme-from-site.mjs <address>              # a theme from the body's own site
```

To transcribe printed tables, start from [the brief][tr].



The mark
--------

A lens over ruled lines: a ledger made legible. `brand/` has the mark at
every size (SVG, following the light or dark color scheme, with light and
dark versions; PNG at 16 to 512 px; `favicon.ico`). Below 48 px use the
simpler drawings (`ledgible-32.svg`, `ledgible-16.svg`).

[tr]: docs/transcription.md
