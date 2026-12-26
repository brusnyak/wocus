/* Pure table conversions for paste: HTML elements and plain-text flavors.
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

/* --- Markdown (GFM) tables -------------------------------------------------
 * Spec (github.github.com/gfm, Tables extension): rows of cells separated by
 * pipes; leading/trailing pipes are OPTIONAL; a delimiter row of hyphen
 * cells (optional colons) separates header from body. */

function isMdSeparatorLine(line) {
  const t = line.trim()
  if (!t.includes('-')) return false
  if (!t.includes('|') && !/^\s*:?-{1,}:?\s*$/.test(t)) return false
  const cells = t.split('|')
  // strip optional leading/trailing pipe empties
  const body = cells.filter((c, idx) =>
    !((idx === 0 || idx === cells.length - 1) && c.trim() === ''))
  return body.length > 0 && body.every((c) => /^\s*:?-{1,}:?\s*$/.test(c))
}

function splitMdRow(line) {
  let t = line.trim()
  if (t.startsWith('|')) t = t.slice(1)
  if (t.endsWith('|')) t = t.slice(0, -1)
  return t.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'))
}

function isMdRowLine(line) {
  return line.includes('|') && line.trim() !== ''
}

/* --- Unicode box-drawing / ASCII (+---+---|) tables -------------------------
 * Lines built from ─ │ ┌ ┬ ┐ ├ ┼ ┤ └ ┴ ┘ (or the ASCII + - | equivalents),
 * e.g. pasted from a terminal, LLM output, or tabulate-style renderers. */

const BOX_BORDER_START = /^[┌├└+]/

function isBoxBorderLine(line) {
  const t = line.trim()
  if (!t) return false
  if (/^[┌├└]/.test(t) && t.includes('─')) return true
  if (/^\+[-=]+/.test(t)) return true
  return false
}

function isBoxLine(line) {
  const t = line.trim()
  if (!t) return false
  if (isBoxBorderLine(t)) return true
  return t.includes('│')
}

function splitBoxRow(line) {
  const t = line.trim()
  const sep = t.includes('│') ? '│' : '|'
  let cells = t.split(sep).map((c) => c.trim())
  if (cells.length && cells[0] === '') cells.shift()
  if (cells.length && cells[cells.length - 1] === '') cells.pop()
  return cells
}

function parseBoxBlock(blockLines) {
  const rows = []
  for (const line of blockLines) {
    if (isBoxBorderLine(line.trim())) continue
    const cells = splitBoxRow(line)
    if (cells.length) rows.push(cells)
  }
  if (rows.length < 1) return null
  const colCount = Math.max(...rows.map((r) => r.length))
  if (colCount < 2) return null
  const nodes = rows.map((cells, idx) => {
    const padded = cells.slice(0, colCount)
    while (padded.length < colCount) padded.push('')
    return rowNode(padded, idx === 0)
  })
  return { type: 'table', content: nodes }
}

/**
 * Split plain pasted text into segments: real tables (GFM markdown, TSV,
 * unicode box-drawing / ASCII tables) and paragraphs. Returns null when the
 * text contains no table block at all, so callers can fall through to the
 * editor's default paste (formatting intact).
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
  const appendContinuation = (rows, extra) => {
    const lastRow = rows[rows.length - 1]
    if (!lastRow || !lastRow.content.length) return false
    const lastCell = lastRow.content[lastRow.content.length - 1]
    const para = lastCell.content[0]
    const cur = para && para.content && para.content[0] ? para.content[0].text : ''
    para.content = [{ type: 'text', text: cur ? `${cur} ${extra}` : extra }]
    return true
  }
  while (i < lines.length) {
    // Box-drawing / ASCII table block
    if (isBoxLine(lines[i])) {
      const block = []
      while (i < lines.length && lines[i].trim() !== '') {
        const line = lines[i]
        const isData = isBoxLine(line) || (block.length > 0 && /^\s*\|/.test(line))
        if (!isData) break
        block.push(line)
        i++
      }
      const table = parseBoxBlock(block)
      if (table) {
        segments.push(table)
        foundTable = true
        continue
      }
      block.forEach(pushPara)
      continue
    }
    // Markdown table: header line (contains |) + delimiter row + body lines.
    // Body lines without a pipe directly following a row are hard-wrapped
    // continuations of the last cell (common in copied long-cell tables).
    if (isMdRowLine(lines[i]) && i + 1 < lines.length && isMdSeparatorLine(lines[i + 1])) {
      const header = splitMdRow(lines[i])
      const rows = [rowNode(header, true)]
      i += 2
      while (i < lines.length && lines[i].trim() !== '') {
        if (isMdRowLine(lines[i])) {
          const cells = splitMdRow(lines[i])
          if (cells.length === header.length) {
            rows.push(rowNode(cells, false))
          } else if (!appendContinuation(rows, lines[i].replace(/\|/g, ' ').replace(/\s+/g, ' ').trim())) {
            break
          }
          i++
        } else if (appendContinuation(rows, lines[i].trim())) {
          i++
        } else {
          break
        }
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
