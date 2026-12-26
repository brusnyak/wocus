import { Extension } from '@tiptap/core'
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state'

const blocks = [
  { id: 'h1', label: 'Heading 1', icon: 'H1' },
  { id: 'h2', label: 'Heading 2', icon: 'H2' },
  { id: 'h3', label: 'Heading 3', icon: 'H3' },
  { id: 'toggle', label: 'Toggle', icon: '▶' },
  { id: 'page', label: 'Page', icon: '📄' },
  { id: 'todo', label: 'To-Do List', icon: '☐' },
  { id: 'bullet', label: 'Bullet List', icon: '•' },
  { id: 'number', label: 'Numbered List', icon: '1.' },
  { id: 'calendar', label: 'Calendar / Date', icon: '📅' },
  { id: 'table', label: 'Table', icon: '▦' },
  { id: 'image', label: 'Image (upload)', icon: '🖼️' },
  { id: 'file', label: 'File (upload)', icon: '📎' },
  { id: 'divider', label: 'Divider', icon: '—' },
  { id: 'code', label: 'Code Block', icon: '<>' },
]

let menu = null
let selectedIndex = 0
let filterText = ''
let slashX = 0
let slashY = 0
let tableGrid = null

function clampPos(x, y, width, height) {
  const vw = window.innerWidth
  const vh = window.innerHeight
  let nx = x
  let ny = y
  if (nx + width > vw - 8) nx = vw - width - 8
  if (nx < 8) nx = 8
  if (ny + height > vh - 8) ny = vh - height - 8
  if (ny < 8) ny = 8
  return { x: nx, y: ny }
}

function exec(id, editor) {
  switch (id) {
    case 'h1': editor.commands.toggleHeading({ level: 1 }); break
    case 'h2': editor.commands.toggleHeading({ level: 2 }); break
    case 'h3': editor.commands.toggleHeading({ level: 3 }); break
    case 'page':
      document.dispatchEvent(new CustomEvent('wocus-create-page'))
      hideMenu(); return
    case 'toggle':
      editor.commands.insertContent({
        type: 'details',
        content: [
          { type: 'detailsSummary', content: [{ type: 'text', text: 'Toggle' }] },
          { type: 'detailsContent', content: [{ type: 'paragraph' }] }
        ]
      })
      break
    case 'todo': editor.commands.toggleTaskList(); break
    case 'bullet': editor.commands.toggleBulletList(); break
    case 'number': editor.commands.toggleOrderedList(); break
    case 'calendar':
      const now = new Date()
      const dateStr = now.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' })
      editor.commands.insertContent(dateStr)
      break
    case 'divider': editor.commands.setHorizontalRule(); break
    case 'code': editor.commands.toggleCodeBlock(); break
    case 'table':
      openTableGrid(editor)
      return   // grid keeps its own lifecycle; do not hide/focus away yet
    case 'image':
      document.dispatchEvent(new CustomEvent('wocus-pick-file', { detail: { accept: 'image/*' } }))
      hideMenu(); return
    case 'file':
      document.dispatchEvent(new CustomEvent('wocus-pick-file', { detail: { accept: '*/*' } }))
      hideMenu(); return
  }
  hideMenu()
}

function openTableGrid(editor) {
  hideTableGrid()
  const maxRows = 10
  const maxCols = 10
  const cell = 24
  const gap = 2
  const gridW = maxCols * cell + (maxCols - 1) * gap + 18
  const gridH = 20 + 15 + maxRows * (cell + gap) + 15 + 18
  const { x: gx, y: gy } = clampPos(slashX, slashY + 6, gridW, gridH)

  const grid = document.createElement('div')
  grid.id = 'table-grid'
  grid.style.cssText = `position:fixed;left:${gx}px;top:${gy}px;z-index:220;display:flex;flex-direction:column;gap:7px;background:var(--surface);border:1px solid var(--border);border-radius:10px;padding:9px;box-shadow:var(--shadow-lg);font-family:var(--font-sans);`
  const label = document.createElement('div')
  label.style.cssText = `text-align:center;font-size:12px;color:var(--muted);font-weight:600;letter-spacing:0.4px;text-transform:uppercase;`
  label.textContent = 'Insert table'
  grid.appendChild(label)

  const size = document.createElement('div')
  size.style.cssText = `text-align:center;font-size:11px;color:var(--accent);font-weight:700;`
  size.textContent = '1 × 1'
  grid.appendChild(size)

  const wrap = document.createElement('div')
  wrap.style.cssText = `display:grid;grid-template-columns:repeat(${maxCols},${cell}px);gap:${gap}px;`
  const selected = { r: 0, c: 0 }
  const cells = []
  for (let r = 0; r < maxRows; r++) {
    for (let c = 0; c < maxCols; c++) {
      const cellEl = document.createElement('div')
      cellEl.style.cssText = `width:${cell}px;height:${cell}px;border:1px solid var(--border);border-radius:2px;cursor:pointer;`
      cellEl.onmouseenter = () => { selected.r = r; selected.c = c; refresh() }
      cellEl.onclick = () => {
        insertTable(editor, selected.r + 1, selected.c + 1)
        hideTableGrid()
      }
      wrap.appendChild(cellEl)
      cells.push({ el: cellEl, r, c })
    }
  }
  grid.appendChild(wrap)

  const hint = document.createElement('div')
  hint.style.cssText = `font-size:11px;color:var(--muted);text-align:center;padding-top:2px;`
  hint.textContent = '↕↔ to size · Enter to insert · Esc to cancel'
  grid.appendChild(hint)

  document.body.appendChild(grid)
  tableGrid = grid
  refresh()

  function refresh() {
    size.textContent = `${selected.r + 1} × ${selected.c + 1}`
    cells.forEach(({ el, r, c }) => {
      const active = r <= selected.r && c <= selected.c
      el.style.background = active ? 'var(--accent)' : ''
      el.style.borderColor = active ? 'var(--accent)' : 'var(--border)'
    })
  }

  function hideTableGrid() {
    if (tableGrid) { tableGrid.remove(); tableGrid = null }
    document.removeEventListener('keydown', onKey)
  }

  function onKey(e) {
    if (e.key === 'Escape') { hideTableGrid(); return }
    if (e.key === 'ArrowRight') { selected.c = Math.min(selected.c + 1, maxCols - 1); e.preventDefault(); refresh(); return }
    if (e.key === 'ArrowLeft') { selected.c = Math.max(selected.c - 1, 0); e.preventDefault(); refresh(); return }
    if (e.key === 'ArrowDown') { selected.r = Math.min(selected.r + 1, maxRows - 1); e.preventDefault(); refresh(); return }
    if (e.key === 'ArrowUp') { selected.r = Math.max(selected.r - 1, 0); e.preventDefault(); refresh(); return }
    if (e.key === 'Enter') { insertTable(editor, selected.r + 1, selected.c + 1); hideTableGrid(); e.preventDefault(); return }
  }
  document.addEventListener('keydown', onKey)

  function insertTable(editor, rows, cols) {
    editor.chain().focus().insertTable({ rows, cols, withHeaderRow: true }).run()
  }
}

function hideTableGrid() {
  if (tableGrid) { tableGrid.remove(); tableGrid = null }
}

function getFiltered() {
  if (!filterText) return blocks
  const q = filterText.toLowerCase()
  return blocks.filter(b => b.label.toLowerCase().includes(q) || b.id.toLowerCase().includes(q))
}

function render(editor) {
  if (!menu) return
  const items = getFiltered()
  if (selectedIndex >= items.length) selectedIndex = 0
  if (selectedIndex < 0) selectedIndex = items.length - 1
  menu.innerHTML = ''
  items.forEach((b, i) => {
    const btn = document.createElement('button')
    btn.className = 'slash-item'
    if (i === selectedIndex) btn.classList.add('slash-selected')
    btn.innerHTML = `<span style="width:22px;text-align:center;font-size:12px;opacity:0.7">${b.icon}</span><span>${b.label}</span>`
    // Hover must NOT re-render (innerHTML rebuild destroys the button under the
    // cursor mid-click — reproduced: real mouse click on /table did nothing).
    btn.onmouseenter = () => {
      selectedIndex = i
      menu.querySelectorAll('.slash-selected').forEach((el) => el.classList.remove('slash-selected'))
      btn.classList.add('slash-selected')
    }
    btn.onclick = () => exec(b.id, editor)
    menu.appendChild(btn)
  })
}

function showMenu(x, y, editor) {
  hideMenu()
  hideTableGrid()
  selectedIndex = 0
  filterText = ''
  slashX = x
  slashY = y
  const { x: nx, y: ny } = clampPos(x, y, 210, 260)
  menu = document.createElement('div')
  menu.id = 'slash-menu'
  menu.style.cssText = `position:fixed;left:${nx}px;top:${ny}px;z-index:210;background:var(--surface);border:1px solid var(--border);border-radius:10px;box-shadow:var(--shadow-lg);padding:7px;min-width:210px;font-family:var(--font-sans);font-size:13px;`
  render(editor)
  document.body.appendChild(menu)
}

function hideMenu() {
  if (menu) { menu.remove(); menu = null }
  filterText = ''
  selectedIndex = 0
}

export default Extension.create({
  name: 'slash',

  addKeyboardShortcuts() {
    return { Escape: () => { hideMenu(); hideTableGrid(); return false } }
  },

  onSelectionUpdate() { if (menu) hideMenu() },

  addProseMirrorPlugins() {
    const editor = this.editor
    return [new Plugin({
      key: new PluginKey('slash'),
      props: {
        handleKeyDown(view, event) {
          if (menu || tableGrid) {
            const items = getFiltered()
            if (event.key === 'Escape') { hideMenu(); hideTableGrid(); return true }
            if (tableGrid) {
              // arrow keys are handled by the global listener in openTableGrid
              if (event.key === 'Escape') { hideTableGrid(); return true }
              return false
            }
            if (event.key === 'ArrowDown') { event.preventDefault(); selectedIndex = (selectedIndex + 1) % items.length; render(editor); return true }
            if (event.key === 'ArrowUp') { event.preventDefault(); selectedIndex = (selectedIndex - 1 + items.length) % items.length; render(editor); return true }
            if (event.key === 'Enter' || event.key === 'Tab') {
              event.preventDefault()
              const item = items[selectedIndex]
              if (item) exec(item.id, editor)
              return true
            }
            if (event.key === 'Backspace') { hideMenu(); return false }
            if (event.key.length === 1 && !event.ctrlKey && !event.metaKey && !event.altKey) {
              filterText += event.key
              selectedIndex = 0
              render(editor)
              if (getFiltered().length === 0) hideMenu()
              return true
            }
            return false
          }

          if (event.key === '/' && !event.ctrlKey && !event.metaKey) {
            const { selection } = view.state
            const { $from } = selection
            // Trigger when nothing precedes the cursor in this block. (Not
            // "selection empty + empty parent": after select-all+delete PM
            // leaves a non-collapsed selection at doc level — reproduced.)
            const beforeCursor = $from.parent.textContent.slice(0, $from.parentOffset)
            if (beforeCursor === '') {
              if (!selection.empty) {
                view.dispatch(view.state.tr.setSelection(
                  TextSelection.create(view.state.doc, $from.pos)
                ).scrollIntoView())
              }
              const coords = view.coordsAtPos($from.pos)
              showMenu(coords.left, coords.bottom, editor)
              return true
            }
          }

          return false
        }
      }
    })]
  }
})
