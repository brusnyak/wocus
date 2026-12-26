<script>
  import { onMount } from 'svelte'
  import { Editor } from '@tiptap/core'
  import { TextSelection } from '@tiptap/pm/state'
  import StarterKit from '@tiptap/starter-kit'
  import Placeholder from '@tiptap/extension-placeholder'
  import TaskList from '@tiptap/extension-task-list'
  import Link from '@tiptap/extension-link'
  import { KanbanTaskItem } from './kanbanTaskItem.js'
  import { Details, DetailsContent, DetailsSummary } from './toggle.js'
  import SlashCommandExtension from './slash.js'
  import { playKeySound } from './typingSound.js'
  import { FileNode } from './fileNode.js'
  import { Table, TableRow, TableCell, TableHeader } from '@tiptap/extension-table'
  import { handleFilesTransfer } from './upload.js'
  import { htmlTableToTipTap, plainTextToSegments } from './tableUtils.js'

  let { onUpdate, onReady, noteId = null, createFileFn = null } = $props()

  let el
  let editor

  /* ------------------------------------------------------------------ */
  /*  Paste: Excel / HTML tables -> TipTap table nodes                  */
  /* ------------------------------------------------------------------ */
  function handlePasteTable(event, tipTap) {
    try {
      const dt = event.clipboardData
      if (!dt) return false
      const html = dt.getData('text/html')
      if (html && /<table/i.test(html)) {
        const tmp = document.createElement('div')
        tmp.innerHTML = html
        const table = tmp.querySelector('table')
        if (table) {
          // Only intercept a BARE table (Excel/Sheets cell-range copy). Mixed
          // documents go through ProseMirror's own clipboard parser, which
          // parses tables via the schema and preserves surrounding content
          // (prosemirror-view clipboard.ts parseFromClipboard).
          const outside = tmp.cloneNode(true)
          outside.querySelector('table')?.remove()
          const outsideText = (outside.textContent || '').trim()
          if (!outsideText) {
            const json = htmlTableToTipTap(table)
            if (json) {
              event.preventDefault()
              tipTap.chain().focus().insertContent(json).run()
              return true
            }
          }
        }
      }
      // Plain-text flavors: markdown tables and TSV (Excel copy without HTML).
      // Only intercept when a real table block is detected; otherwise fall
      // through so ProseMirror's default paste keeps formatting/links.
      const text = dt.getData('text/plain')
      if (text && text.includes('\n')) {
        const segments = plainTextToSegments(text)
        if (segments) {
          event.preventDefault()
          tipTap.chain().focus().insertContent(segments).run()
          return true
        }
      }
      return false
    } catch {
      // Never let a malformed paste crash the editor — fall through to plain-text handling.
      return false
    }
  }

  /* ------------------------------------------------------------------ */
  /*  Table toolbar: add / remove rows & columns                        */
  /* ------------------------------------------------------------------ */
  let tableToolbar = null

  /* Absolute PM position of a text cursor at the start of a cell's first block.
   * (TextSelection.near from a cell-start boundary either lands before the
   * cell — table commands then silently no-op — or throws in findFrom.) */
  function textPosInCell(view, cell) {
    const pos = view.posAtDOM(cell, 0)
    if (pos === null || typeof pos !== 'number') return null
    const resolvedPos = view.state.doc.resolve(pos)
    const parentName = resolvedPos.parent.type.name
    if (parentName === 'tableCell' || parentName === 'tableHeader') return pos + 1
    return pos
  }

  function selectCellPos(view, cell) {
    const target = textPosInCell(view, cell)
    if (target === null) return null
    return TextSelection.create(view.state.doc, target)
  }

  /* Locate the table cell containing the current selection (PM state, not DOM events). */
  function getCellInfo(view) {
    const { state } = view
    const fromPos = state.selection.$from
    let currentPos = null
    for (let d = fromPos.depth; d >= 1; d--) {
      const node = fromPos.node(d)
      if (node.type.name === 'tableCell' || node.type.name === 'tableHeader') {
        currentPos = fromPos.before(d)
        break
      }
    }
    if (currentPos === null) return null
    // nodeDOM (not domAtPos): at a cell-start boundary domAtPos may return the
    // row/tbody element, whose closest('td,th') is null (reproduced).
    let cell = null
    try {
      const dom = view.nodeDOM(currentPos)
      const el = dom && (dom.nodeType === 1 ? dom : dom.parentElement)
      cell = el ? el.closest?.('td, th') : null
    } catch {}
    if (!cell) {
      const result = view.domAtPos(currentPos)
      if (!result) return null
      cell = (result.node.nodeType === 1 ? result.node : result.node.parentElement)
        ?.closest?.('td, th')
    }
    if (!cell) return null
    const table = cell.closest('table')
    if (!table) return null
    const cells = Array.from(table.querySelectorAll('th, td'))
    return { cell, table, cells, isLastCell: cells[cells.length - 1] === cell }
  }

  function selectDomCell(view, cellEl) {
    const target = textPosInCell(view, cellEl)
    if (target === null) return false
    view.dispatch(view.state.tr.setSelection(TextSelection.create(view.state.doc, target)).scrollIntoView())
    view.focus()
    return true
  }

  /* Enter (last cell) / Tab (last cell): append a row below and focus its first cell. */
  function addRowBelowAndFocusFirst(view, tipTap) {
    const ok = tipTap.commands.addRowAfter()
    if (!ok) return false
    const info = getCellInfo(view)
    if (!info) return true
    const rows = Array.from(info.table.querySelectorAll('tr'))
    const lastRow = rows[rows.length - 1]
    const firstCell = lastRow && lastRow.querySelector('th, td')
    if (firstCell) selectDomCell(view, firstCell)
    return true
  }

  /* Move ProseMirror selection to the next/previous table cell (Tab / Shift+Tab). */
  function navigateCell(view, forward, tipTap) {
    const info = getCellInfo(view)
    if (!info) return false
    const { cell, table, isLastCell } = info
    if (forward && isLastCell) return addRowBelowAndFocusFirst(view, tipTap)
    const rows = Array.from(table.querySelectorAll('tr'))
    let target = null
    let found = false
    if (forward) {
      for (const row of rows) {
        const cells = Array.from(row.querySelectorAll('th, td'))
        for (const c of cells) {
          if (found) { target = c; break }
          if (c === cell) found = true
        }
        if (target) break
      }
    } else {
      for (let ri = rows.length - 1; ri >= 0; ri--) {
        const cells = Array.from(rows[ri].querySelectorAll('th, td'))
        for (let ci = cells.length - 1; ci >= 0; ci--) {
          const c = cells[ci]
          if (found) { target = c; break }
          if (c === cell) found = true
        }
        if (target) break
      }
      if (!target) {
        const last = rows[rows.length - 1]
        target = last?.querySelector('th, td') || null
      }
    }
    if (!target) return false
    return selectDomCell(view, target)
  }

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

  function showTableToolbar(view, cell, tipTap) {
    hideTableToolbar()
    const rect = cell.getBoundingClientRect()
    const bar = document.createElement('div')
    bar.className = 'table-toolbar'
    const { x, y } = clampPos(rect.left, rect.top - 42, 320, 36)
    bar.style.cssText = `position:fixed;left:${x}px;top:${y}px;z-index:140;display:flex;gap:4px;background:var(--surface);border:1px solid var(--border);border-radius:6px;padding:4px;box-shadow:var(--shadow-lg);font-family:var(--font-sans);font-size:12px;`
    const btn = (label, cmd, title) => {
      const b = document.createElement('button')
      b.type = 'button'
      b.textContent = label
      b.title = title
      b.className = 'table-toolbar-btn'
      b.style.cssText = `border:1px solid var(--border);background:var(--surface-hover);color:var(--fg);border-radius:4px;padding:2px 8px;cursor:pointer;font:inherit;font-size:11.5px;`
      b.onmouseenter = () => { b.style.background = 'var(--hover)'; b.style.borderColor = 'var(--accent)' }
      b.onmouseleave = () => { b.style.background = 'var(--surface-hover)'; b.style.borderColor = 'var(--border)' }
      b.onclick = (e) => {
        e.preventDefault(); e.stopPropagation()
        // place selection inside the clicked cell so cell commands apply
        view.dispatch(view.state.tr.setSelection(selectCellPos(view, cell) || TextSelection.near(view.state.doc, view.state.selection.$from.pos)).scrollIntoView())
        view.focus()
        const ok = tipTap.commands[cmd]()
        if (!ok) return
        // reposition toolbar on the (possibly shifted) cell
        if (cell.isConnected) { showTableToolbar(view, cell, tipTap) } else { hideTableToolbar() }
      }
      bar.appendChild(b)
    }
    btn('↑ Row', 'addRowBefore', 'Insert row above')
    btn('↓ Row', 'addRowAfter', 'Insert row below')
    btn('← Col', 'addColumnBefore', 'Insert column left')
    btn('→ Col', 'addColumnAfter', 'Insert column right')
    btn('− Row', 'deleteRow', 'Delete row')
    btn('− Col', 'deleteColumn', 'Delete column')
    btn('↔ Merge', 'mergeCells', 'Merge selected cells')
    btn('↕ Split', 'splitCell', 'Split cell')
    btn('✕ Table', 'deleteTable', 'Delete table')
    const headerBtn = document.createElement('button')
    headerBtn.type = 'button'
    headerBtn.textContent = '⊕ Header'
    headerBtn.title = 'Toggle header row'
    headerBtn.className = 'table-toolbar-btn'
    headerBtn.style.cssText = `border:1px solid var(--border);background:var(--surface-hover);color:var(--fg);border-radius:4px;padding:2px 8px;cursor:pointer;font:inherit;font-size:11.5px;`
    headerBtn.onclick = (e) => {
      e.preventDefault(); e.stopPropagation()
      view.dispatch(view.state.tr.setSelection(selectCellPos(view, cell) || TextSelection.near(view.state.doc, view.state.selection.$from.pos)).scrollIntoView())
      view.focus()
      tipTap.commands.toggleHeaderRow()
      if (cell.isConnected) { showTableToolbar(view, cell, tipTap) } else { hideTableToolbar() }
    }
    bar.appendChild(headerBtn)
    const close = document.createElement('button')
    close.type = 'button'
    close.textContent = '✕'
    close.title = 'Close'
    close.style.cssText = `border:1px solid var(--border);background:transparent;color:var(--muted);border-radius:4px;padding:2px 6px;cursor:pointer;font:inherit;font-size:11.5px;margin-left:6px;`
    close.onclick = (e) => { e.preventDefault(); e.stopPropagation(); hideTableToolbar() }
    bar.appendChild(close)
    document.body.appendChild(bar)
    tableToolbar = bar
  }

  function hideTableToolbar() {
    if (tableToolbar) { tableToolbar.remove(); tableToolbar = null }
  }

  document.addEventListener('mousedown', (e) => {
    if (tableToolbar && !tableToolbar.contains(e.target)) hideTableToolbar()
  })

  onMount(() => {
    const tipTap = new Editor({
      element: el,
      content: '',
      extensions: [
        StarterKit.configure({
          heading: { levels: [1, 2, 3] },
          link: false,
        }),
        Placeholder.configure({
          placeholder: 'Type / for blocks, or just start writing...'
        }),
        TaskList,
        KanbanTaskItem.configure({ nested: true }),
        Link.configure({ openOnClick: false }),
        Details,
        DetailsContent,
        DetailsSummary,
        SlashCommandExtension,
        FileNode,
        Table.configure({ resizable: true }),
        TableRow,
        TableHeader,
        TableCell,
      ],
      editorProps: {
        handleKeyDown(view, event) {
          // Excel-like cell navigation inside tables (selection-based, not event.target)
          if ((event.key === 'Tab' || event.key === 'Enter')
              && !event.ctrlKey && !event.metaKey && !event.altKey) {
            const info = getCellInfo(view)
            if (info) {
              if (event.key === 'Tab') {
                event.preventDefault()
                navigateCell(view, !event.shiftKey, tipTap)
                return true
              }
              // Enter in the last cell -> new row below (owner expectation, Excel-like).
              // Enter elsewhere in a cell keeps the default (new paragraph in cell).
              if (info.isLastCell) {
                event.preventDefault()
                playKeySound('enter')
                addRowBelowAndFocusFirst(view, tipTap)
                return true
              }
            }
          }

          // Typing sounds only — slash commands are owned by SlashCommandExtension
          if (event.repeat) return false
          if (event.ctrlKey || event.metaKey || event.altKey) return false
          const key = event.key
          if (key === 'Enter') playKeySound('enter')
          else if (key === 'Backspace') playKeySound('backspace')
          else if (key === ' ' || key === 'Spacebar') playKeySound('space')
          else if (key.length === 1) playKeySound('letter')
          return false
        },
        handlePaste(_view, event) {
          if (handlePasteTable(event, tipTap)) return true
          return handleFilesTransfer(event, tipTap, {
            noteId,
            createFile: createFileFn,
          })
        },
        handleDrop(_view, event) {
          return handleFilesTransfer(event, tipTap, {
            noteId,
            createFile: createFileFn,
          })
        },
        handleDOMEvents: {
          mouseup: (view, event) => {
            const cell = event.target.closest('td, th')
            if (cell) {
              // Defer toolbar reveal so ProseMirror first moves the cursor into the cell
              requestAnimationFrame(() => showTableToolbar(view, cell, tipTap))
            }
          },
          click: (view, event) => {
            const summary = event.target.closest('summary')
            if (summary) {
              event.preventDefault()
              const details = summary.closest('details')
              if (details) {
                const newOpen = !details.open
                details.open = newOpen
                try {
                  const pos = view.posAtDOM(details, 0)
                  if (pos !== null && pos >= 0 && pos <= view.state.doc.content.size) {
                    const resolved = view.state.doc.resolve(pos)
                    if (resolved.depth >= 1) {
                      const togglePos = resolved.before(1)
                      const node = view.state.doc.nodeAt(togglePos)
                      if (node && node.type.name === 'details') {
                        const tr = view.state.tr.setNodeMarkup(togglePos, null, { ...node.attrs, open: newOpen })
                        view.dispatch(tr)
                      }
                    }
                  }
                } catch {}
              }
              return true
            }
            const link = event.target.closest('a')
            if (link && link.href?.startsWith('page://')) {
              event.preventDefault()
              const noteId = parseInt(link.href.replace('page://', ''), 10)
              if (!isNaN(noteId)) {
                window.dispatchEvent(new CustomEvent('wocus-navigate-page', { detail: { noteId } }))
              }
              return true
            }
            return false
          }
        }
      },
      onUpdate: ({ editor: ed }) => {
        const { view } = ed
        try {
          view.dom.querySelectorAll('details').forEach(el => {
            const pos = view.posAtDOM(el, 0)
            if (pos !== null && pos >= 0 && pos <= view.state.doc.content.size) {
              const resolved = view.state.doc.resolve(pos)
              if (resolved.depth >= 1) {
                const nodePos = resolved.before(1)
                const node = view.state.doc.nodeAt(nodePos)
                if (node && node.type.name === 'details') {
                  el.open = !!node.attrs.open
                }
              }
            }
          })
        } catch {}
        onUpdate?.({
          html: ed.getHTML(),
          json: ed.getJSON(),
          text: ed.getText()
        })
      }
    })

    onReady?.({
      getText: () => tipTap.getText(),
      getHTML: () => tipTap.getHTML(),
      getJSON: () => tipTap.getJSON(),
      setContent: (c) => tipTap.commands.setContent(c, false),
      focus: () => tipTap.commands.focus(),
      getEditor: () => tipTap
    })

    return () => { tipTap.destroy() }
  })
</script>

<div bind:this={el} class="editor"></div>

<style>
  .editor { min-height: 60vh; outline: none; }
  .editor :global(.ProseMirror) {
    outline: none; min-height: 60vh; padding: 1rem 0;
  }
  .editor :global(.ProseMirror p.is-editor-empty:first-child::before) {
    color: var(--placeholder);
    content: attr(data-placeholder);
    float: left; height: 0; pointer-events: none;
  }
  .editor :global(.ProseMirror h1) { font-size: 2em; font-weight: 700; margin: 1.2em 0 0.5em; letter-spacing: -0.02em; }
  .editor :global(.ProseMirror h2) { font-size: 1.5em; font-weight: 600; margin: 1em 0 0.4em; }
  .editor :global(.ProseMirror h3) { font-size: 1.2em; font-weight: 600; margin: 0.8em 0 0.3em; }
  .editor :global(.ProseMirror ul) { padding-left: 1.5em; }
  .editor :global(.ProseMirror ol) { padding-left: 1.5em; }
  .editor :global(.ProseMirror pre) {
    background: var(--code-bg); border-radius: var(--radius-sm);
    padding: 1em; overflow-x: auto; margin: 0.5em 0;
  }
  .editor :global(.ProseMirror code) { font-size: 0.9em; }
  .editor :global(.ProseMirror hr) { border: none; border-top: 1px solid var(--border); margin: 1.5em 0; }
  .editor :global(.ProseMirror blockquote) {
    border-left: 3px solid var(--accent); padding-left: 1em; margin: 0.5em 0; color: var(--muted);
  }
  .editor :global(.ProseMirror ul[data-type="taskList"]) { list-style: none; padding: 0; }
  .editor :global(.ProseMirror ul[data-type="taskList"] li) { display: flex; align-items: flex-start; gap: 0.5em; }
  .editor :global(.ProseMirror ul[data-type="taskList"] li label) { display: flex; align-items: center; gap: 0.5em; cursor: pointer; min-height: 1.6em; }
  .editor :global(.ProseMirror ul[data-type="taskList"] li input[type="checkbox"]) { margin: 0; width: 14px; height: 14px; cursor: pointer; vertical-align: middle; }
  .editor :global(.ProseMirror ul[data-type="taskList"] li p) { margin: 0; min-height: 1.2em; }
  .editor :global(.ProseMirror details) { margin: 0.5em 0; }
  .editor :global(.ProseMirror details summary) { cursor: pointer; font-weight: 600; list-style: none; }
  .editor :global(.ProseMirror details summary)::marker,
  .editor :global(.ProseMirror details summary)::-webkit-details-marker { display: none; content: ''; }
  .editor :global(.ProseMirror details summary)::before {
    content: '▸'; display: inline-block; width: 1em;
    transition: transform 0.15s; color: var(--muted);
  }
  .editor :global(details[open] > summary::before) { transform: rotate(90deg); }
  .editor :global(.ProseMirror details > div) { padding-left: 1em; }

  /* Tables — Excel-like */
  .editor :global(.ProseMirror table) {
    border-collapse: collapse;
    table-layout: fixed;
    width: 100%;
    margin: 0.9em 0;
    border: 1px solid var(--table-border);
    border-radius: var(--radius-sm);
    overflow: hidden;
    background: var(--table-cell-bg);
  }
  .editor :global(.ProseMirror table [contenteditable="false"]) { pointer-events: none; }
  .editor :global(.ProseMirror th),
  .editor :global(.ProseMirror td) {
    border: 1px solid var(--table-border);
    padding: 7px 10px;
    vertical-align: top;
    position: relative;
    min-width: 70px;
    font-size: 0.92em;
    color: var(--ink);
  }
  .editor :global(.ProseMirror th) {
    background: var(--table-header-bg);
    font-weight: 700;
    text-align: left;
    color: var(--fg);
    border-bottom: 2px solid var(--accent);
  }
  .editor :global(.ProseMirror tr:nth-child(even) td) { background: var(--table-row-hover); }
  .editor :global(.ProseMirror tr.selectedCell),
  .editor :global(.ProseMirror .selectedCell:after) { background: color-mix(in srgb, var(--accent) 14%, transparent); }
  .editor :global(.ProseMirror .selectedCell:after) {
    content: ''; position: absolute; inset: 0; pointer-events: none;
  }
  .editor :global(.ProseMirror table p) { margin: 0; }
  .editor :global(.ProseMirror .tableWrapper) { overflow-x: auto; margin: 0.9em 0; }
  .editor :global(.ProseMirror .column-resize-handle) {
    position: absolute; right: -2px; top: 0; bottom: 0; width: 4px;
    background: var(--accent); pointer-events: none;
  }

  /* Table toolbar (add/remove rows & columns) */
  :global(.table-toolbar-btn:hover) { background: var(--accent-bg); color: var(--accent-hover); border-color: var(--accent); }

  .editor :global(a[href^="page://"]) {
    display: inline-flex; align-items: center; gap: 4px;
    padding: 1px 8px 1px 4px; border-radius: 4px;
    background: color-mix(in srgb, var(--accent) 10%, transparent);
    color: var(--accent); text-decoration: none;
    font-weight: 500; font-size: 0.9em;
    cursor: pointer; transition: background 0.12s;
    border: 1px solid color-mix(in srgb, var(--accent) 20%, transparent);
  }
  .editor :global(a[href^="page://"]:hover) {
    background: color-mix(in srgb, var(--accent) 20%, transparent);
  }

  :global(.slash-item) {
    display: flex; align-items: center; gap: 8px; width: 100%;
    padding: 6px 8px; border: none; background: none; cursor: pointer;
    border-radius: 6px; color: var(--fg); text-align: left; font-family: var(--font-sans); font-size: 13px;
  }
  :global(.slash-item:hover), :global(.slash-item.slash-selected) { background: var(--hover); color: var(--fg); }
</style>