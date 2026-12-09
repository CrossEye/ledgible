// Read an uploaded spreadsheet into a grid (rows of cell values): CSV or
// XLSX, first worksheet. Numbers stay numbers; formulas give their results.

import ExcelJS from 'exceljs'

export const csvGrid = (s) => {
  const rows = []
  let row = [], cell = '', quoted = false
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (quoted) {
      if (ch === '"' && s[i + 1] === '"') { cell += '"'; i++ }
      else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === ',') { row.push(cell); cell = '' }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && s[i + 1] === '\n') i++
      row.push(cell); rows.push(row); row = []; cell = ''
    } else cell += ch
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row) }
  return rows
}

const cellValue = (v) => {
  if (v === null || v === undefined) return ''
  if (typeof v === 'object') {
    if ('result' in v) return cellValue(v.result)
    if ('richText' in v) return v.richText.map((t) => t.text).join('')
    if ('text' in v) return v.text
    if (v instanceof Date) return v.toISOString().slice(0, 10)
  }
  return v
}

export const xlsxGrid = async (buffer) => {
  const wb = new ExcelJS.Workbook()
  await wb.xlsx.load(buffer)
  const ws = wb.worksheets[0]
  const rows = []
  ws.eachRow({ includeEmpty: true }, (row, n) => {
    const cells = []
    row.eachCell({ includeEmpty: true }, (cell, c) => { cells[c - 1] = cellValue(cell.value) })
    rows[n - 1] = Array.from(cells, (v) => (v === undefined ? '' : v))
  })
  return Array.from(rows, (r) => r ?? [])
}

export const readGrid = async (name, buffer) =>
  (/\.xlsx$/i.test(name) ? xlsxGrid(buffer) : csvGrid(buffer.toString('utf8').replace(/^\uFEFF/, '')))
