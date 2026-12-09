// Workbooks for table downloads: one sheet per table, colored by column kind
// as on the site, with the source and notes. From RHAM's export.js.

import ExcelJS from 'exceljs'

const FILLS = { actual: 'FFE9F0F7', current: 'FFE9F0F7', proposed: 'FFFCF3E1', change: 'FFF3F2F1', percent: 'FFF3F2F1' }
const HEADS = { actual: 'FFC6D6E9', current: 'FFC6D6E9', proposed: 'FFF0D6A2', change: 'FFDDDAD6', percent: 'FFDDDAD6' }
const FORMATS = {
  actual: '#,##0;(#,##0);"-"',
  current: '#,##0;(#,##0);"-"',
  proposed: '#,##0;(#,##0);"-"',
  change: '#,##0;(#,##0);"-"',
  percent: '0.00%;-0.00%;"-"',
  count: '#,##0.##;-#,##0.##;"-"',
}

// Sheet names: at most 31 characters, unique in the workbook.
export const sheetName = (id, taken) => {
  const base = id.slice(0, 28)
  const name = [base, ...Array.from({ length: 50 }, (_, i) => `${base}~${i + 2}`)].find((n) => !taken.has(n))
  taken.add(name)
  return name
}

const cellValue = (value, kind) => (value == null ? null : kind === 'percent' && typeof value === 'number' ? value / 100 : value)

const addSheet = (workbook, table, name, note) => {
  const ws = workbook.addWorksheet(name, { views: [{ state: 'frozen', ySplit: 3 }] })
  ws.addRow([table.title]).font = { bold: true, size: 13 }
  const src = [table.source ?? []].flat().filter((s) => s.doc).map((s) => `${s.doc}${s.page ? `, p. ${s.page}` : ''}`).join('; ')
  ws.addRow([[src ? `Source: ${src}.` : '', note ?? ''].filter(Boolean).join(' ')]).font = { italic: true, size: 9, color: { argb: 'FF666666' } }
  const header = ws.addRow(table.columns.map((c) => c.title))
  header.font = { bold: true }
  table.columns.forEach((c, i) => {
    const cell = header.getCell(i + 1)
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: HEADS[c.kind] ?? 'FFEDEDED' } }
    cell.alignment = { wrapText: true, vertical: 'bottom', horizontal: c.kind ? 'right' : 'left' }
  })
  for (const r of table.rows) {
    const row = ws.addRow(table.columns.map((c) => cellValue(r[c.key], c.kind)))
    const type = r.type ?? 'item'
    table.columns.forEach((c, i) => {
      const cell = row.getCell(i + 1)
      if (FORMATS[c.kind]) cell.numFmt = FORMATS[c.kind]
      if (FILLS[c.kind] && type !== 'group') cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: FILLS[c.kind] } }
      if (type === 'total' || type === 'subtotal') {
        cell.font = { bold: true }
        cell.border = { top: { style: type === 'total' ? 'medium' : 'thin' } }
      }
      if (type === 'group') cell.font = { bold: true, italic: true }
    })
  }
  table.columns.forEach((c, i) => {
    const longest = Math.max(c.title.length / 1.6, ...table.rows.map((r) => String(r[c.key] ?? '').length))
    ws.getColumn(i + 1).width = Math.min(c.kind ? 16 : 60, Math.max(10, longest + 3))
  })
  if (table.notes?.length) {
    ws.addRow([])
    for (const n of table.notes) ws.addRow([`Note: ${n}`]).font = { size: 9, italic: true }
  }
}

// A workbook of tables as a Buffer. note: a line under each title (an
// instance's site.tables.note, such as "Unofficial transcription.").
export const workbook = async (tables, { creator, note } = {}) => {
  const book = new ExcelJS.Workbook()
  if (creator) book.creator = creator
  const taken = new Set()
  for (const t of tables) addSheet(book, t, sheetName(t.id, taken), note)
  return Buffer.from(await book.xlsx.writeBuffer())
}
