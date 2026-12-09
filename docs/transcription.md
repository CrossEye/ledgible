Transcribing budget tables
==========================

A brief for whoever turns a printed budget table into data for a Ledgible
site: a person, or an agent given this page and the document. The result is a
table set, `{ "tables": [ ... ] }`, in an instance's `data/tables/<set>.json`,
or one table uploaded through the console. Check it with:

```sh
node tools/validate-tables.mjs <file.json> [--tolerance 3]
```

Accuracy and traceability matter more than anything else. Every figure on the
site must be one a reader can find, on the page cited, in a public document.



The rules
---------

  - **Transcribe exactly.** Keep the document's row order, labels and
    figures. One table per printed table.

  - **Read the page, not the text layer.** PDF text extraction often
    scrambles columns (QuickBooks "Budget vs. Actual" reports do). When the
    extracted text does not line up, render the page to an image and read
    that. `pdftotext -layout` is a first look, never the last word.

  - **Never silently fix a number.** If a total does not match its rows, or
    a figure is misprinted, keep what is printed and say so in the table's
    `notes`, with both figures ("Source prints '$1,4668,862'; the column
    total gives $1,468,862."). A correction made anywhere else goes in the
    instance's checks ledger.

  - **Check every sum the document prints.** Items add to subtotals,
    subtotals (or items) to totals. List what you checked in `checked`. A
    printed book that rounds each line will be off by a dollar or two; say
    so once in `notes`, or give the table a `tolerance`.

  - **Cite public sources only.** `source` names the document as published
    (`doc`), its printed page (`page`), and its address (`url`) if it has
    one. Never a path on someone's computer, a mail folder, or anything
    private.

  - **Date the table.** A table shows on the site from the morning after its
    `date` (or its `stage`'s date: the step it belongs to). A table that grows
    through the year (a row per levy sheet, a column per revision) dates each
    row or column that came later, with its own `date`, so an earlier
    snapshot never shows a later figure.



The format
----------

```json
{
  "id": "object-summary",
  "title": "Operating budget by object category",
  "stage": "proposed-2026-01-26",
  "source": { "doc": "2026-27 Proposed Budget Book", "page": 6, "url": "https://..." },
  "unit": "dollars",
  "columns": [
    { "key": "label", "title": "Object category" },
    { "key": "fy24", "title": "2023-24 Actual", "kind": "actual" },
    { "key": "fy26", "title": "2025-26 Approved", "kind": "current" },
    { "key": "fy27", "title": "2026-27 Proposed", "kind": "proposed" },
    { "key": "diff", "title": "Difference", "kind": "change" },
    { "key": "pct", "title": "% change", "kind": "percent" }
  ],
  "rows": [
    { "label": "Salaries (100s)", "fy26": 19522520, "fy27": 20358199, "diff": 835679, "pct": 4.28 },
    { "label": "Total", "type": "total", "fy26": 32914464, "fy27": 34539588, "diff": 1625124, "pct": 4.94 }
  ],
  "notes": ["..."],
  "checked": ["Sum of item rows equals Total in fy26 and fy27"]
}
```

  - `id`: kebab-case, stable, descriptive. `title`: as printed.
  - Columns: the first is the row label. `kind` on a figure column gives its
    color and format: `actual`, `current`, `proposed`, `change`, `percent`,
    `count`. No `kind` for text.
  - Rows: `type` is `item` (the default), `group` (a heading without
    figures), `subtotal` or `total`. A row may carry keys that are not
    columns (an account code, the vote it belongs to).
  - Numbers are plain: dollars as numbers (no `$`, no commas; cents only if
    printed), percents as `4.28`, negatives as negatives, blank or "-" as
    `null`.
  - A row or column added later in the year: `"date": "2026-05-12"`.



From a spreadsheet
------------------

The console also takes a table as a spreadsheet (CSV or Excel): the first
row holds the headings, each figure column marked with its kind in brackets
(`2026-27 Proposed [proposed]`), an optional `type` column gives row types,
and a row labeled Total is the total. The same checks apply.
