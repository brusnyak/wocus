/* Pure HTML-table -> TipTap table JSON conversion.
 * No Svelte / TipTap dependencies — easily unit-testable with JSDOM. */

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
