/* Pure HTML-table -> TipTap table JSON conversion.
 * No Svelte / TipTap dependencies — easily unit-testable with JSDOM. */

function cellNode(text, isHeader) {
  return {
    type: isHeader ? 'tableHeader' : 'tableCell',
    attrs: {},
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  }
}

function rowNode(cells, isHeaderRow) {
  return {
    type: 'tableRow',
    content: cells.map((c) => cellNode(c, isHeaderRow)),
  }
}

const MD_SEPARATOR = /^\|?[\s:|-]+\|?$/

function isMdTableLine(line) {
  const t = line.trim()
  return t.startsWith('|') && t.includes('|', 1)
}

function splitMdRow(line) {
  let t = line.trim()
  if (t.startsWith('|')) t = t.slice(1)
  if (t.endsWith('|')) t = t.slice(0, -1)
  return t.split('|').map((c) => c.trim())
}

/**
 * Split plain pasted text into segments: real tables (markdown or TSV) and
 * paragraphs. Returns null when the text contains no table block at all, so
 * callers can fall through to the editor's default paste (formatting intact).
 */
export function plainTextToSegments(text) {
  if (!text || !text.includes('\n')) return null
  const lines = text.replace(/\r\n?/g, '\n').split('\n')
  const segments = []
  let foundTable = false
  let i = 0
  const pushPara = (line) => {
    const t = line.trim()
    if (t) segments.push({ type: 'paragraph', content: [{ type: 'text', text: t }] })
  }
  while (i < lines.length) {
    // Markdown table: header line + separator line + body lines
    if (isMdTableLine(lines[i]) && i + 1 < lines.length && MD_SEPARATOR.test(lines[i + 1].trim()) && lines[i + 1].includes('-')) {
      const header = splitMdRow(lines[i])
      const rows = [rowNode(header, true)]
      i += 2
      while (i < lines.length && isMdTableLine(lines[i])) {
        rows.push(rowNode(splitMdRow(lines[i]), false))
        i++
      }
      segments.push({ type: 'table', content: rows })
      foundTable = true
      continue
    }
    // TSV block: consecutive lines containing tabs (Excel plain-text copy)
    if (lines[i].includes('\t')) {
      const rows = []
      let first = true
      while (i < lines.length && lines[i].includes('\t')) {
        const cells = lines[i].split('\t').map((c) => c.trim())
        rows.push(rowNode(cells, first))
        first = false
        i++
      }
      if (rows.length >= 2) {
        segments.push({ type: 'table', content: rows })
        foundTable = true
        continue
      }
      // single tabbed line: treat as paragraph text below
      if (rows.length === 1) {
        pushPara(lines[i - 1])
        continue
      }
    }
    pushPara(lines[i])
    i++
  }
  return foundTable ? segments : null
}


/* Convert an HTML <table> element (e.g. pasted from Excel / Sheets) into a
 * TipTap table document node. Handles thead/th headers, colspan and rowspan. */
export function htmlTableToTipTap(tableEl) {
  if (!tableEl || !tableEl.querySelectorAll) return null
  const rows = Array.from(tableEl.querySelectorAll('tr'))
  if (!rows.length) return null
  const hasThead = !!tableEl.querySelector('thead')
  const content = []
  rows.forEach((row, ri) => {
    const isHeaderRow = ri === 0 && (hasThead || row.querySelectorAll('th').length > 0)
    const cells = Array.from(row.querySelectorAll(isHeaderRow ? 'th' : 'th,td'))
    if (!cells.length) return
    const cellNodes = cells.map((cell) => {
      const text = (cell.textContent || '').trim()
      const cellContent = [{ type: 'paragraph', content: [{ type: 'text', text }] }]
      const attrs = {}
      const cs = cell.getAttribute('colspan')
      if (cs) attrs.colspan = parseInt(cs, 10)
      const rs = cell.getAttribute('rowspan')
      if (rs) attrs.rowspan = parseInt(rs, 10)
      return {
        type: isHeaderRow ? 'tableHeader' : 'tableCell',
        attrs,
        content: cellContent,
      }
    })
    content.push({ type: 'tableRow', content: cellNodes })
  })
  return { type: 'table', content }
}
