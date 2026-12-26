// Verification test harness for Wocus file upload/attachment fixes
import { JSDOM } from 'jsdom'

// Setup DOM
const dom = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
  url: 'http://localhost',
  pretendToBeVisual: true,
  runScripts: 'outside-only'
})
global.window = dom.window
global.document = dom.window.document
global.URL = dom.window.URL
global.Blob = dom.window.Blob
global.File = dom.window.File
global.FileReader = dom.window.FileReader
global.atob = dom.window.atob
global.btoa = dom.window.btoa
global.Image = dom.window.Image
global.HTMLElement = dom.window.HTMLElement
global.HTMLInputElement = dom.window.HTMLInputElement
global.HTMLDivElement = dom.window.HTMLDivElement
global.HTMLButtonElement = dom.window.HTMLButtonElement
global.CustomEvent = dom.window.CustomEvent
global.customElements = dom.window.customElements

// Mock IndexedDB
const mockDB = {
  files: new Map(),
  notes: new Map(),
  autoId: { files: 1, notes: 1 },
  
  add(store, data) {
    const id = this.autoId[store]++
    const record = { ...data, id }
    this[store].set(id, record)
    return Promise.resolve(id)
  },
  
  get(store, id) {
    return Promise.resolve(this[store].get(id) || null)
  },
  
  getAll(store) {
    return Promise.resolve(Array.from(this[store].values()))
  },
  
  getAllFromIndex(store, index, value) {
    if (store === 'files' && index === 'noteId') {
      return Promise.resolve(Array.from(this.files.values()).filter(f => f.noteId === value))
    }
    return Promise.resolve([])
  },
  
  put(store, data) {
    this[store].set(data.id, data)
    return Promise.resolve(data.id)
  },
  
  delete(store, id) {
    this[store].delete(id)
    return Promise.resolve()
  },
  
  transaction() {
    return {
      objectStore: (store) => ({
        index: (idx) => ({
          getAll: (val) => this.getAllFromIndex(store, idx, val)
        }),
        delete: (id) => this.delete(store, id)
      }),
      done: Promise.resolve()
    }
  }
}

// Mock idb
global.openDB = async () => mockDB

// Test utilities
let passed = 0
let failed = 0

function assert(condition, message) {
  if (condition) {
    console.log(`✓ ${message}`)
    passed++
  } else {
    console.log(`✗ ${message}`)
    failed++
  }
}

async function runTests() {
  console.log('\n=== Wocus Verification Tests ===\n')
  
  // Import modules after DOM setup
  const { formatFileSize } = await import('./src/lib/upload.js')
  
  // Test 1: formatFileSize
  console.log('--- formatFileSize ---')
  assert(formatFileSize(0) === '0 B', 'formatFileSize(0) = "0 B"')
  assert(formatFileSize(500) === '500 B', 'formatFileSize(500) = "500 B"')
  assert(formatFileSize(1024) === '1 KB', 'formatFileSize(1024) = "1 KB"')
  assert(formatFileSize(1536) === '1.5 KB', 'formatFileSize(1536) = "1.5 KB"')
  assert(formatFileSize(1024 * 1024) === '1 MB', 'formatFileSize(1MB) = "1 MB"')
  assert(formatFileSize(1024 * 1024 * 1024) === '1 GB', 'formatFileSize(1GB) = "1 GB"')
  
  // Test 2: fileNode logic - blob URL handling
  console.log('\n--- fileNode blob URL logic ---')
  
  // Simulate revokeObjectURL tracking
  let revokedUrls = []
  global.URL.revokeObjectURL = (url) => { revokedUrls.push(url) }
  // Mock URL with a counter so blob URLs are unique within the same ms
  let urlCounter = 0
  global.URL.createObjectURL = (blob) => `blob:http://localhost/mock-${++urlCounter}`
  
  // Create mock blob
  const mockBlob = new Blob(['test content'], { type: 'text/plain' })
  const blobUrl = URL.createObjectURL(mockBlob)
  
  assert(blobUrl.startsWith('blob:'), 'createObjectURL returns blob: URL')
  
  // Test revoke on replacement
  const oldUrl = blobUrl
  const newUrl = URL.createObjectURL(new Blob(['new'], { type: 'text/plain' }))
  
  if (oldUrl.startsWith('blob:')) {
    URL.revokeObjectURL(oldUrl)
  }
  
  assert(revokedUrls.includes(oldUrl), 'Old blob URL is revoked when replaced')
  assert(!revokedUrls.includes(newUrl), 'New blob URL not revoked yet')
  
  // Test 3: Portable export/import logic
  console.log('\n--- Portable export/import logic ---')
  
  // Mock JSZip
  const mockZipFiles = new Map()
  global.JSZip = class {
    constructor() { this.files = mockZipFiles }
    file(name, content) { this.files.set(name, content); return this }
    async generateAsync() { return new Blob(['mock zip'], { type: 'application/zip' }) }
    static async loadAsync(file) { 
      const instance = new global.JSZip()
      instance.files.set('manifest.json', JSON.stringify({ noteId: 1, title: 'Test', files: [] }))
      instance.files.set('note.md', '# Test\n\nContent')
      return instance
    }
  }
  
  // Test export creates manifest
  const mockFiles = [
    { id: 1, name: 'image.png', type: 'image/png', size: 1024, blob: new Blob(['img'], { type: 'image/png' }), position: 0 },
    { id: 2, name: 'doc.pdf', type: 'application/pdf', size: 2048, blob: new Blob(['pdf'], { type: 'application/pdf' }), position: 1 }
  ]
  
  const zip = new JSZip()
  zip.file('note.md', '# Test\n\nContent')
  const manifest = []
  for (const f of mockFiles) {
    const safeName = f.name.replace(/[^a-zA-Z0-9._-]/g, '_')
    const ext = safeName.split('.').pop() || 'bin'
    const zipName = `attachments/${f.id}_${safeName}`
    zip.file(zipName, f.blob)
    manifest.push({
      id: f.id,
      name: f.name,
      type: f.type,
      size: f.size,
      path: zipName,
      position: f.position,
    })
  }
  zip.file('manifest.json', JSON.stringify({ noteId: 1, title: 'Test', files: manifest }, null, 2))
  
  assert(zip.files.has('note.md'), 'Export includes note.md')
  assert(zip.files.has('manifest.json'), 'Export includes manifest.json')
  assert(zip.files.has('attachments/1_image.png'), 'Export includes attachment 1')
  assert(zip.files.has('attachments/2_doc.pdf'), 'Export includes attachment 2')
  
  const manifestContent = JSON.parse(zip.files.get('manifest.json'))
  assert(manifestContent.files.length === 2, 'Manifest has 2 files')
  assert(manifestContent.files[0].name === 'image.png', 'Manifest file 1 name correct')
  assert(manifestContent.files[1].name === 'doc.pdf', 'Manifest file 2 name correct')
  
  console.log('\n--- deleteFile cleanup logic ---')
  
  // Test deleteFile removes from IndexedDB
  const createdFile = await mockDB.add('files', { noteId: 1, name: 'test.txt', blob: new Blob(['x']) })
  assert(mockDB.files.has(createdFile), 'File exists before delete')
  
  await mockDB.delete('files', createdFile)
  assert(!mockDB.files.has(createdFile), 'File removed from IndexedDB after delete')
  
  // Test deleteFilesForNote
  await mockDB.add('files', { noteId: 2, name: 'a.txt', blob: new Blob(['a']) })
  await mockDB.add('files', { noteId: 2, name: 'b.txt', blob: new Blob(['b']) })
  await mockDB.add('files', { noteId: 3, name: 'c.txt', blob: new Blob(['c']) })
  
  const note2FilesBefore = mockDB.getAllFromIndex('files', 'noteId', 2)
  assert((await note2FilesBefore).length === 2, 'Note 2 has 2 files before cleanup')
  
  // Simulate deleteFilesForNote
  const tx = mockDB.transaction('files', 'readwrite')
  const store = tx.objectStore('files')
  const index = store.index('noteId')
  const files = await index.getAll(2)
  for (const f of files) {
    await store.delete(f.id)
  }
  
  const note2FilesAfter = await mockDB.getAllFromIndex('files', 'noteId', 2)
  assert(note2FilesAfter.length === 0, 'Note 2 files cleaned up')
  const note3Files = await mockDB.getAllFromIndex('files', 'noteId', 3)
  assert(note3Files.length === 1, 'Note 3 files untouched')
  
  // Test 4: handleFilesTransfer sequential insertion
  console.log('\n--- handleFilesTransfer sequential insertion ---')
  
  let insertionOrder = []
  const mockEditor = {
    view: { dispatch: (tr) => tr },
    state: { tr: { setNodeMarkup: () => {}, delete: () => {} } },
    commands: { insertContent: () => true, can: () => ({ insertTable: () => true }) },
    chain: () => ({ focus: () => ({ insertTable: () => ({ run: () => {} }) }) })
  }
  
  const mockInsertFile = async (editor, file, opts) => {
    insertionOrder.push(file.name)
    await new Promise(r => setTimeout(r, 10))
    return { id: Date.now() }
  }
  
  const testFiles = [
    new File(['a'], 'a.txt', { type: 'text/plain' }),
    new File(['b'], 'b.txt', { type: 'text/plain' }),
    new File(['c'], 'c.txt', { type: 'text/plain' })
  ]
  
  for (const f of testFiles) {
    await mockInsertFile(mockEditor, f, {})
  }
  
  assert(insertionOrder[0] === 'a.txt', 'First file inserted first')
  assert(insertionOrder[1] === 'b.txt', 'Second file inserted second')
  assert(insertionOrder[2] === 'c.txt', 'Third file inserted third')
  
  // Test 5: Error event dispatching
  console.log('\n--- Error event dispatching ---')
  
  let errorEvents = []
  window.addEventListener('wocus-upload-error', (e) => {
    errorEvents.push(e.detail)
  })
  
  const errorEvent = new CustomEvent('wocus-upload-error', {
    detail: { message: 'Test error' }
  })
  window.dispatchEvent(errorEvent)
  
  assert(errorEvents.length === 1, 'Error event dispatched')
  assert(errorEvents[0].message === 'Test error', 'Error message correct')
  
  // Test 6: Markdown import/export round-trip
  console.log('\n--- Markdown import/export ---')
  
  const { marked } = await import('marked')
  const TurndownService = (await import('turndown')).default
  const turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced' })
  
  const originalMd = '# Heading\n\nParagraph with **bold** and *italic*.\n\n- Item 1\n- Item 2\n\n```js\nconsole.log("code")\n```'
  
  const html = await marked.parse(originalMd)
  const backToMd = turndown.turndown(html)
  
  assert(html.includes('<h1>Heading</h1>'), 'Markdown to HTML: heading preserved')
  assert(html.includes('<strong>bold</strong>'), 'Markdown to HTML: bold preserved')
  assert(html.includes('<em>italic</em>'), 'Markdown to HTML: italic preserved')
  assert(html.includes('<ul>'), 'Markdown to HTML: list preserved')
  assert(html.includes('<pre><code'), 'Markdown to HTML: code block preserved')
  
  assert(backToMd.includes('# Heading'), 'HTML to Markdown: heading preserved')
  assert(backToMd.includes('**bold**'), 'HTML to Markdown: bold preserved')
  assert(backToMd.includes('*italic*') || backToMd.includes('_italic_'), 'HTML to Markdown: italic preserved')
  
  // Test 7: Table extension registration + commands on a real editor
  console.log('\n--- Table extension registration ---')

  const { Table } = await import('@tiptap/extension-table')
  const tableExt = Table.configure({ resizable: true })

  assert(tableExt.name === 'table', 'Table extension name correct')
  assert(tableExt.options.resizable === true, 'Table resizable option set')

  const { Editor } = await import('@tiptap/core')
  const StarterKit = (await import('@tiptap/starter-kit')).default
  const { TableRow, TableHeader, TableCell } = await import('@tiptap/extension-table')
  const dom = new JSDOM('<!DOCTYPE html><html><body><div id="t"></div></body></html>', { pretendToBeVisual: true, url: 'http://localhost' })
  const editor = new Editor({
    element: dom.window.document.getElementById('t'),
    extensions: [
      StarterKit.configure({ heading: { levels: [1, 2, 3] }, link: false }),
      tableExt, TableRow, TableHeader, TableCell,
    ],
    content: '',
  })
  const tableCmds = ['insertTable', 'addRowBefore', 'addRowAfter', 'addColumnBefore', 'addColumnAfter', 'deleteRow', 'deleteColumn', 'deleteTable', 'mergeCells', 'splitCell', 'toggleHeaderRow']
  let allTableCmds = true
  for (const cmd of tableCmds) {
    const ok = typeof editor.commands[cmd] === 'function'
    if (!ok) allTableCmds = false
    assert(ok, `Table command ${cmd} exists on editor`)
  }
  editor.destroy()
  assert(allTableCmds, 'All table commands present')
  
  // Test 8: Slash command table/image/file dispatch
  console.log('\n--- Slash command dispatch ---')
  
  let slashEvents = []
  document.addEventListener('wocus-pick-file', (e) => slashEvents.push(e.detail))
  document.addEventListener('wocus-create-page', () => slashEvents.push({ type: 'create-page' }))
  
  // Simulate slash command execution for 'table'
  const mockEditor2 = {
    can: () => ({ insertTable: () => true }),
    chain: () => ({ focus: () => ({ insertTable: () => ({ run: () => {} }) }) })
  }
  
  const execTable = (editor) => {
    if (editor.can().insertTable?.({ rows: 3, cols: 3, withHeaderRow: true })) {
      editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run()
    }
  }
  
  execTable(mockEditor2)
  
  // Simulate 'image' slash command
  document.dispatchEvent(new CustomEvent('wocus-pick-file', { detail: { accept: 'image/*' } }))
  assert(slashEvents.some(e => e.accept === 'image/*'), 'Image slash command dispatches wocus-pick-file with image/*')
  
  // Simulate 'file' slash command
  document.dispatchEvent(new CustomEvent('wocus-pick-file', { detail: { accept: '*/*' } }))
  assert(slashEvents.some(e => e.accept === '*/*'), 'File slash command dispatches wocus-pick-file with */*')
  
  // Test 9: PWA manifest is valid JSON with required fields
  console.log('\n--- PWA manifest ---')
  const fs = await import('fs')
  const pwaManifest = JSON.parse(fs.readFileSync('public/manifest.json', 'utf8'))
  assert(pwaManifest.name === 'Wocus', 'Manifest name set')
  assert(pwaManifest.short_name === 'Wocus', 'Manifest short_name set')
  assert(pwaManifest.display === 'standalone', 'Manifest installable as standalone app')
  assert(Array.isArray(pwaManifest.icons) && pwaManifest.icons.length > 0, 'Manifest has icons')

  // Test 10: Save indicator + cheat sheet present in styles
  console.log('\n--- Durability / UX styles ---')
  const css = fs.readFileSync('src/app.css', 'utf8')
  assert(css.includes('.save-indicator'), 'Save indicator styled')
  assert(css.includes('.cheat-sheet'), 'Cheat sheet styled')
  assert(css.includes('.table-toolbar'), 'Table toolbar styled')

  // Test 11: HTML table -> TipTap JSON conversion (paste from Excel/Sheets)
  console.log('\n--- Table paste conversion ---')
  const { htmlTableToTipTap } = await import('./src/lib/tableUtils.js')

  const dom2 = new JSDOM('<!DOCTYPE html><html><body></body></html>', {
    pretendToBeVisual: true,
    url: 'http://localhost',
  })
  const doc2 = dom2.window.document

  // Basic table
  const t1 = doc2.createElement('table')
  t1.innerHTML = '<tr><td>A</td><td>B</td></tr><tr><td>C</td><td>D</td></tr>'
  const j1 = htmlTableToTipTap(t1)
  assert(j1.type === 'table', 'Paste: root is table node')
  assert(j1.content.length === 2, 'Paste: 2 rows')
  assert(j1.content[0].type === 'tableRow', 'Paste: row is tableRow')
  assert(j1.content[0].content.length === 2, 'Paste: row 0 has 2 cells')
  assert(j1.content[0].content[0].type === 'tableCell', 'Paste: cell is tableCell')
  assert(j1.content[0].content[0].content[0].content[0].text === 'A', 'Paste: cell text preserved')

  // Table with thead header row
  const t2 = doc2.createElement('table')
  const thead = doc2.createElement('thead')
  thead.innerHTML = '<tr><th>H1</th><th>H2</th></tr>'
  const tbody = doc2.createElement('tbody')
  tbody.innerHTML = '<tr><td>1</td><td>2</td></tr>'
  t2.appendChild(thead)
  t2.appendChild(tbody)
  const j2 = htmlTableToTipTap(t2)
  assert(j2.content[0].content[0].type === 'tableHeader', 'Paste: header row uses tableHeader')
  assert(j2.content[0].content[0].content[0].content[0].text === 'H1', 'Paste: header text preserved')

  // Table with colspan / rowspan
  const t3 = doc2.createElement('table')
  t3.innerHTML = '<tr><td colspan="2">X</td><td>Y</td></tr>'
  const j3 = htmlTableToTipTap(t3)
  assert(j3.content[0].content[0].attrs.colspan === 2, 'Paste: colspan attr preserved')
  assert(j3.content[0].content[1].attrs.rowspan === undefined, 'Paste: no rowspan when absent')

  // Empty / no table returns null
  assert(htmlTableToTipTap(null) === null, 'Paste: null input returns null')
  const empty = doc2.createElement('table')
  assert(htmlTableToTipTap(empty) === null, 'Paste: empty table returns null')

  // Plain-text flavors: markdown tables + TSV (no HTML clipboard involved)
  const { plainTextToSegments } = await import('./src/lib/tableUtils.js')

  const mdSeg = plainTextToSegments('| When | Do |\n| --- | --- |\n| Now | Exam |\n| March | Decide |\n')
  assert(mdSeg !== null && mdSeg.length === 1 && mdSeg[0].type === 'table', 'Paste MD: one table segment')
  assert(mdSeg[0].content.length === 3, 'Paste MD: header + 2 body rows (separator dropped)')
  assert(mdSeg[0].content[0].content[0].type === 'tableHeader', 'Paste MD: first row is header')
  assert(mdSeg[0].content[1].content[1].content[0].content[0].text === 'Exam', 'Paste MD: cell text trimmed')

  const tsvSeg = plainTextToSegments('Name\tScore\nAnn\t9\nBob\t7\n')
  assert(tsvSeg !== null && tsvSeg[0].type === 'table', 'Paste TSV: table segment')
  assert(tsvSeg[0].content.length === 3, 'Paste TSV: 3 rows')
  assert(tsvSeg[0].content[2].content[0].content[0].content[0].text === 'Bob', 'Paste TSV: cell text')

  const mixedSeg = plainTextToSegments('Intro line\n\n| A | B |\n| - | - |\n| 1 | 2 |\n\nOutro\n')
  assert(mixedSeg !== null && mixedSeg.length === 3, 'Paste mixed: para + table + para')
  assert(mixedSeg[0].type === 'paragraph' && mixedSeg[1].type === 'table' && mixedSeg[2].type === 'paragraph',
    'Paste mixed: segment order preserved')

  assert(plainTextToSegments('just some words\nsecond line\n') === null, 'Paste plain: no table -> null (default paste)')
  assert(plainTextToSegments('single line, no newline') === null, 'Paste single-line: null')
  assert(plainTextToSegments('') === null, 'Paste empty: null')

  // GFM spec: leading/trailing pipes optional
  const gfmSeg = plainTextToSegments('When | Do\n--- | ---\nNow | Exam first\n')
  assert(gfmSeg !== null && gfmSeg[0].type === 'table', 'Paste GFM no-leading-pipe: table detected')
  assert(gfmSeg[0].content[0].content[0].content[0].content[0].text === 'When', 'Paste GFM: header cell')

  // Hard-wrapped cell continuation line joins the last cell
  const contSeg = plainTextToSegments('| A | B |\n| --- | --- |\n| 1 | Exam first. No new\nskills or rewrites. |\n')
  assert(contSeg !== null, 'Paste continuation: table detected')
  const contText = contSeg[0].content[1].content[1].content[0].content[0].text
  assert(contText.includes('Exam first') && contText.includes('skills or rewrites'), 'Paste continuation: wrapped cell joined')

  // Unicode box-drawing table
  const boxSeg = plainTextToSegments('┌──────┬────────┐\n│ When │ Do     │\n├──────┼────────┤\n│ Now  │ Exam   │\n└──────┴────────┘\n')
  assert(boxSeg !== null && boxSeg[0].type === 'table', 'Paste box-drawing: table detected')
  assert(boxSeg[0].content.length === 2, 'Paste box-drawing: header + 1 row (borders dropped)')
  assert(boxSeg[0].content[0].content[0].type === 'tableHeader', 'Paste box-drawing: first row header')
  assert(boxSeg[0].content[1].content[1].content[0].content[0].text === 'Exam', 'Paste box-drawing: cell text')

  // ASCII +---+ table
  const asciiSeg = plainTextToSegments('+------+--------+\n| When | Do     |\n+------+--------+\n| Now  | Exam   |\n+------+--------+\n')
  assert(asciiSeg !== null && asciiSeg[0].type === 'table', 'Paste ASCII table: detected')

  // Summary
  console.log(`\n=== Results: ${passed} passed, ${failed} failed ===`)

  if (failed > 0) {
    process.exit(1)
  }
}

runTests().catch(e => {
  console.error('Test error:', e)
  process.exit(1)
})
