<script>
  import { onMount } from 'svelte'
  import { TextSelection } from '@tiptap/pm/state'
  import { ensureNote, saveNote, getDb, getAllNotes, getNote, createNote, deleteNote, createFile } from './lib/db.js'
  import { getSettings } from './lib/settings.svelte.js'
  import { organizeWithAI } from './lib/ai.js'
  import Editor from './lib/Editor.svelte'
  import SettingsModal from './lib/SettingsModal.svelte'
  import HelpModal from './lib/HelpModal.svelte'
  import AboutModal from './lib/AboutModal.svelte'
  import Sidebar from './lib/Sidebar.svelte'
  import ChatPanel from './lib/ChatPanel.svelte'
  import KanbanBoard from './lib/KanbanBoard.svelte'
  import SmartLinks from './lib/SmartLinks.svelte'
  import Backlinks from './lib/Backlinks.svelte'
  import NoteSidebar from './lib/NoteSidebar.svelte'
  import { detectSensitiveData, transcribeAudio } from './lib/ai.js'
  import { insertFile } from './lib/upload.js'

  let s = getSettings()
  let settingsOpen = $state(false)
  let helpOpen = $state(false)
  let aboutOpen = $state(false)
  let note = $state(null)
  let loaded = $state(false)
  let currentNoteId = $state(null)
  let notes = $state([])
  let sidebarCollapsed = $state(true)
// Burger + right-side buttons stay hidden until the pointer reaches the top band or right edge
let chromeShown = $state(false)
let chromeTimer
  let organizing = $state(false)
  let error = $state('')
  let headingElements = $state([])
  let editorApi = $state(null)
  let searchOpen = $state(false)
  let searchQuery = $state('')
  let searchMatches = $state([])
  let searchIndex = $state(0)
  let searchInputEl = $state(null)
  let globalSearchResults = $state([])
  let listening = $state(false)
  let interimText = $state('')
  let refreshSidebar = $state(null)
  let deletedNoteIds = $state(new Set())

  const FONTS = ['monospace', 'serif', 'sans-serif']
  let fontIndex = $state(0)

  const THEMES = ['auto', 'light', 'dark', 'solarized']
  let themeIndex = $state(0)

let systemPrefersDark = $state(false)

let charCount = $state(0)
let wordCount = $state(0)
let uiHidden = $state(false)
let lastActivity = $state(Date.now())
let fileInput = $state(null)
let attachFileInput = $state(null)
let portableInput = $state(null)
let showTemplateMenu = $state(false)
let templateName = $state('')
let templates = $state([])
let markdownView = $state(false)
let markdownSource = $state('')
let kanbanOpen = $state(false)
let noteTags = $state([])

  $effect(() => {
    document.documentElement.classList.toggle('ui-hidden', uiHidden)
  })

let theme = $derived(THEMES[themeIndex])
let resolvedTheme = $derived(theme === 'auto' ? (systemPrefersDark ? 'dark' : 'light') : theme)
let font = $derived(FONTS[fontIndex])

  let saveTimer

  $effect(() => {
    if (theme === 'auto') {
      document.documentElement.removeAttribute('data-theme')
    } else {
      document.documentElement.setAttribute('data-theme', theme)
    }
  })

  async function load() {
    await s.load()
    const all = await getAllNotes()
    notes = all
    let n
    if (all.length > 0) {
      n = all[0]
    } else {
      n = await createNote({ title: 'Untitled' })
      notes = [n]
    }
    currentNoteId = n.id
    themeIndex = THEMES.indexOf(s.themeMode)
    if (themeIndex === -1) themeIndex = 0
    if (!n.content && (n.rawContent || n.organizedContent)) {
      n.content = n.organizedContent || n.rawContent || ''
      n.html = n.organizedHtml || n.rawHtml || ''
      n.text = n.organizedText || n.rawText || ''
    }
    if (!n.content) n.content = ''
    if (!n.text) n.text = ''
    note = n
    updateCounts(note.text)
    loaded = true
  }

  async function handleSelectNote(id) {
    if (id === currentNoteId || !loaded) return
    if (note) await saveNote({ ...$state.snapshot(note), id: currentNoteId })
    const n = await getNote(id)
    if (!n) return
    currentNoteId = id
    note = n
    noteTags = []
    if (window.innerWidth <= 768) sidebarCollapsed = true
    headingElements = extractSections(n.content || '').map(s => s.heading)
    updateCounts(n.text || '')
    requestAnimationFrame(() => {
      if (editorApi) {
        const raw = n.content || '{"type":"doc","content":[]}'
        if (raw.trim().startsWith('{')) {
          try { editorApi.setContent(JSON.parse(raw)) } catch { editorApi.setContent('') }
        } else {
          // HTML content (e.g. from AI-generated notes)
          try { editorApi.setContent(raw) } catch { editorApi.setContent('') }
        }
        editorApi.focus()
      }
    })
  }

  async function handleDeleteNote(id) {
    deletedNoteIds.add(id)
    await deleteNote(id)
    notes = notes.filter(n => n.id !== id)
    await refreshSidebar?.()
    if (currentNoteId === id) {
      const next = notes[0]
      if (next) {
        const n = await getNote(next.id)
        currentNoteId = next.id
        note = n
        noteTags = []
        updateCounts(n?.text || '')
        requestAnimationFrame(() => {
          if (editorApi && n) {
            const raw = n.content || '{"type":"doc","content":[]}'
            if (raw.trim().startsWith('{')) {
              try { editorApi.setContent(JSON.parse(raw)) } catch { editorApi.setContent('') }
            } else {
              try { editorApi.setContent(raw) } catch { editorApi.setContent('') }
            }
            editorApi.focus()
          }
        })
      } else {
        currentNoteId = null
        note = null
      }
    }
  }

  function autoTitle(text) {
    const firstLine = (text || '').trim().split('\n')[0] || ''
    return firstLine.slice(0, 60) || 'Untitled'
  }

  async function handleCreatePage(e) {
    const name = prompt('New page name:', '')
    if (!name) return
    const sub = await createNote({ title: name, parentId: currentNoteId })
    notes = await getAllNotes()
    if (editorApi) {
      const editor = editorApi.getEditor()
      editor.commands.insertContent({
        type: 'paragraph',
        content: [{
          type: 'text',
          text: `📄 ${name}`,
          marks: [{ type: 'link', attrs: { href: `page://${sub.id}` } }]
        }]
      })
    }
  }

  function handleNavigateToPage(e) {
    handleSelectNote(e.detail.noteId)
  }

  function updateCounts(text) {
    charCount = text?.length || 0
    wordCount = text?.match(/\S+/g)?.length || 0
  }

  function queueSave() {
    clearTimeout(saveTimer)
    saveTimer = setTimeout(async () => {
      if (!note || !currentNoteId || deletedNoteIds.has(currentNoteId)) return
      await saveNote($state.snapshot(note))
    }, 400)
  }

  function handleUpdate({ html, json, text }) {
    if (!note || !loaded) return
    note.content = JSON.stringify(json)
    note.html = html
    note.text = text
    updateCounts(text)
    queueSave()
    const t = autoTitle(text)
    if (t !== note.title) {
      note.title = t
      saveNote({ ...$state.snapshot(note), id: currentNoteId }).then(() => {
        getAllNotes().then(all => { notes = all })
      })
    }
  }

  async function toggleMarkdownView() {
    if (markdownView) {
      markdownView = false
    } else {
      const TurndownService = (await import('turndown')).default
      const turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced' })
      const md = turndown.turndown(note?.html || '')
      const { marked } = await import('marked')
      markdownSource = await marked.parse(md)
      markdownView = true
    }
  }

  function handleApplySuggestion(text) {
    if (!editorApi) return
    const { view } = editorApi.getEditor()
    const { state, dispatch } = view
    const tr = state.tr.insertText('\n' + text, state.selection.to)
    dispatch(tr)
    view.focus()
    const html = editorApi.getHTML()
    const json = editorApi.getJSON()
    const plainText = editorApi.getText()
    note.html = html
    note.content = JSON.stringify(json)
    note.text = plainText
    updateCounts(plainText)
    queueSave()
  }

  function blocksToTipTapNode(b) {
    const text = (b.content || '').toString()
    switch (b.type) {
      case 'heading':
        return { type: 'heading', attrs: { level: b.level || 1 }, content: [{ type: 'text', text }] }
      case 'text':
        return { type: 'paragraph', content: [{ type: 'text', text }] }
      case 'toggle':
        return {
          type: 'details',
          attrs: { open: false },
          content: [
            { type: 'detailsSummary', content: [{ type: 'text', text }] },
            { type: 'detailsContent', content: (b.children || []).map(c => ({ type: 'paragraph', content: [{ type: 'text', text: c.content || '' }] })) }
          ]
        }
      case 'divider':
        return { type: 'horizontalRule' }
      case 'todo':
        return {
          type: 'taskList',
          content: [{ type: 'taskItem', attrs: { checked: b.checked || false }, content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }]
        }
      case 'bullet':
        return {
          type: 'bulletList',
          content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }]
        }
      case 'number':
        return {
          type: 'orderedList',
          content: [{ type: 'listItem', content: [{ type: 'paragraph', content: [{ type: 'text', text }] }] }]
        }
      case 'code':
        return { type: 'codeBlock', content: [{ type: 'text', text }] }
      default:
        return { type: 'paragraph', content: [{ type: 'text', text }] }
    }
  }

  function blocksToTipTapJson(blocks) {
    return { type: 'doc', content: blocks.map(blocksToTipTapNode) }
  }

  function blocksToHtml(blocks) {
    return blocks.map(b => {
      switch (b.type) {
        case 'heading': return `<h${b.level}>${b.content}</h${b.level}>`
        case 'text': return `<p>${b.content}</p>`
        case 'toggle': return `<details><summary>${b.content}</summary>${(b.children || []).map(c => `<p>${c.content}</p>`).join('')}</details>`
        case 'divider': return '<hr>'
        case 'todo': return `<ul data-type="taskList"><li><label><input type="checkbox" ${b.checked ? 'checked' : ''}>${b.content}</label></li></ul>`
        case 'bullet': return `<p>• ${b.content}</p>`
        case 'number': return `<ol><li>${b.content}</li></ol>`
        case 'code': return `<pre><code>${b.content}</code></pre>`
        default: return `<p>${b.content || ''}</p>`
      }
    }).join('')
  }

  function extractSections(jsonStr) {
    if (!jsonStr) return []
    try {
      const data = typeof jsonStr === 'string' ? JSON.parse(jsonStr) : jsonStr
      const blocks = Array.isArray(data) ? data : (data.content || [])
      const sections = []
      let currentSection = { heading: null, index: 0 }
      blocks.forEach((b, i) => {
        if (b.type === 'divider' || b.type === 'horizontalRule') {
          sections.push({ ...currentSection, isDivider: true })
          currentSection = { heading: null, index: i + 1 }
        } else if (b.type === 'heading' && (b.level === 1 || b.level === 2)) {
          const text = b.content
            ? (Array.isArray(b.content) ? b.content.map(c => c.text || '').join('') : b.content)
            : ''
          currentSection.heading = { level: b.level || 1, content: text, blockIndex: i }
        }
      })
      if (currentSection.heading || sections.length === 0) {
        sections.push(currentSection)
      }
      return sections.filter(s => s.heading)
    } catch { return [] }
  }

  $effect(() => {
    if (note?.content) {
      headingElements = extractSections(note.content).map(s => s.heading)
    } else { headingElements = [] }
  })

  async function organize() {
    if (!s.hasApiKey()) { error = 'Add an API key in Settings first.'; return }
    const latestText = note?.text || ''
    if (!latestText) { error = 'Nothing to organize — write some text first.'; return }
    const sensitive = detectSensitiveData(latestText)
    if (sensitive) {
      const msg = `Your note may contain sensitive data:\n\n${sensitive.join('\n')}\n\nThis will be sent to ${s.modelName} at ${s.apiEndpoint}. Continue?`
      if (!confirm(msg)) { organizing = false; return }
    }
    organizing = true; error = ''
    try {
      const result = await organizeWithAI(latestText, {
        apiEndpoint: s.apiEndpoint, apiKey: s.apiKey, modelName: s.modelName, linkAnalysis: s.linkAnalysis, enableTagging: true
      })
      if (result?.blocks && result.blocks.length > 0) {
        const tipTapJson = blocksToTipTapJson(result.blocks)
        note.content = JSON.stringify(tipTapJson)
        note.html = blocksToHtml(result.blocks)
        note.text = result.blocks.map(b => b.content || '').join('\n')
        await saveNote($state.snapshot(note))
        requestAnimationFrame(() => loadContent())
      } else { error = 'AI returned empty content. Try again.' }
      if (result?.tags) {
        noteTags = result.tags
        note.tags = result.tags
        await saveNote($state.snapshot(note))
      }
    } catch (e) { error = e.message || 'Failed to organize' }
    organizing = false
  }

  function handleUpdateTodos(updatedJson) {
    if (!note) return
    note.content = updatedJson
    requestAnimationFrame(() => {
      if (editorApi) {
        try { editorApi.setContent(JSON.parse(updatedJson)) } catch {}
      }
    })
    try {
      const parsed = JSON.parse(updatedJson)
      const html = parsed.content ? parsed.content.map(b => {
        if (b.type === 'taskList') return '<ul data-type="taskList">' + (b.content || []).map(i => {
          const status = i.attrs?.status || (i.attrs?.checked ? 'done' : 'todo')
          return `<li data-status="${status}"><label><input type="checkbox" ${status === 'done' ? 'checked' : ''}>${i.content?.[0]?.content?.[0]?.text || ''}</label></li>`
        }).join('') + '</ul>'
        return ''
      }).join('\n') : ''
      const text = parsed.content ? parsed.content.map(b => {
        if (b.type === 'taskList') return (b.content || []).map(i => `[${i.attrs?.checked ? 'x' : ' '}] ${i.content?.[0]?.content?.[0]?.text || ''}`).join('\n')
        return ''
      }).join('\n') : ''
      if (html) {
        note.html = html
        note.text = text
      }
    } catch {}
    queueSave()
  }

  function loadContent() {
    if (!editorApi) return
    if (note?.content) {
      try { editorApi.setContent(JSON.parse(note.content)) } catch { }
    }
  }

  function handleReady(api) {
    editorApi = api
    loadContent()
  }

  function handleNavigate(index) {
    if (!editorApi) return
    const { view } = editorApi.getEditor()
    const headings = view.dom.querySelectorAll('h1, h2')
    if (headings[index]) headings[index].scrollIntoView({ behavior: 'smooth' })
  }

  function getCurrentEditor() { return editorApi }

  let searchDebounce = null

  function doSearch() {
    clearTimeout(searchDebounce)
    searchDebounce = setTimeout(() => {
      const q = searchQuery.trim()
      if (!q || q.length < 1) { searchMatches = []; globalSearchResults = []; return }
      const lower = q.toLowerCase()

      // In-editor search (current note)
      const editor = getCurrentEditor()
      const matches = []
      if (editor) {
        const view = editor.getEditor().view
        const doc = view.state.doc
        doc.descendants((node, pos) => {
          if (node.isText && node.text) {
            let idx = node.text.toLowerCase().indexOf(lower)
            while (idx !== -1) {
              matches.push({ from: pos + idx, to: pos + idx + q.length })
              idx = node.text.toLowerCase().indexOf(lower, idx + 1)
            }
          }
        })
      }
      searchMatches = matches
      searchIndex = 0

      // Global search across all notes
      const results = []
      for (const n of notes) {
        const titleLower = n.title.toLowerCase()
        const textLower = (n.text || '').toLowerCase()
        const titleMatch = titleLower.includes(lower)
        const textMatch = textLower.includes(lower)
        if (titleMatch || textMatch) {
          // Find a snippet
          let snippet = ''
          if (textMatch) {
            const idx = textLower.indexOf(lower)
            const start = Math.max(0, idx - 50)
            const end = Math.min(textLower.length, idx + q.length + 50)
            snippet = (start > 0 ? '...' : '') + (n.text || '').slice(start, end).replace(/\n/g, ' ') + (end < textLower.length ? '...' : '')
          }
          results.push({ noteId: n.id, title: n.title, icon: n.icon || '📄', snippet, isTitleMatch: titleMatch && !textMatch })
        }
      }
      globalSearchResults = results
    }, 100)
  }

  function navigateToMatch(index) {
    const editor = getCurrentEditor()
    if (!editor || !searchMatches.length) return
    const { state, dispatch } = editor.getEditor().view
    const tr = state.tr.setSelection(TextSelection.create(state.doc, searchMatches[index].from, searchMatches[index].to))
    dispatch(tr.scrollIntoView())
    editor.getEditor().view.focus()
  }

  function nextMatch() {
    if (searchMatches.length === 0) return
    searchIndex = (searchIndex + 1) % searchMatches.length
    navigateToMatch(searchIndex)
  }

  function prevMatch() {
    if (searchMatches.length === 0) return
    searchIndex = (searchIndex - 1 + searchMatches.length) % searchMatches.length
    navigateToMatch(searchIndex)
  }

   let mediaRecorder = null
   let mediaStream = null
   let audioChunks = []

   function toggleVoice() {
      if (listening) {
        if (mediaRecorder && mediaRecorder.state !== 'inactive') {
          mediaRecorder.stop()
        }
        return
      }

      if (!navigator.mediaDevices?.getUserMedia) {
        error = 'Microphone access not supported in this browser.'
        return
      }
      if (!s.hasApiKey()) {
        error = 'Configure an API key in Settings to use voice input.'
        return
      }
      if (s.isOllama()) {
        error = 'Voice input requires OpenAI or OpenRouter (Ollama does not support audio).'
        return
      }

      audioChunks = []
      listening = true
      interimText = 'Listening...'

      navigator.mediaDevices.getUserMedia({ audio: true }).then(stream => {
        mediaStream = stream
        const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
          ? 'audio/webm;codecs=opus'
          : 'audio/webm'
        mediaRecorder = new MediaRecorder(stream, { mimeType: mime })

        mediaRecorder.ondataavailable = (e) => {
          if (e.data.size > 0) audioChunks.push(e.data)
        }

        mediaRecorder.onstop = async () => {
          interimText = 'Transcribing...'
          const blob = new Blob(audioChunks, { type: mime })
          try {
            const text = await transcribeAudio(blob, s.apiEndpoint, s.apiKey)
            const editor = getCurrentEditor()
            if (editor && text.trim()) {
              const { view } = editor.getEditor()
              view.focus()
              const tr = view.state.tr.insertText(text.trim() + ' ', view.state.selection.to)
              view.dispatch(tr)
            }
          } catch (e) {
            error = e.message || 'Transcription failed'
          }
          interimText = ''
          listening = false
          mediaStream?.getTracks().forEach(t => t.stop())
          mediaStream = null
          mediaRecorder = null
        }

        mediaRecorder.start()
      }).catch(e => {
        listening = false
        interimText = ''
        error = 'Microphone access denied. Please check browser permissions.'
      })
    }

  function toggleSearch() {
    searchOpen = !searchOpen
    if (!searchOpen) { searchQuery = ''; searchMatches = []; globalSearchResults = []; searchIndex = 0 }
    else requestAnimationFrame(() => searchInputEl?.focus())
  }

  function cycleTheme() {
    themeIndex = (themeIndex + 1) % THEMES.length
    s.themeMode = theme
    s.save()
  }

  function cycleFont() { fontIndex = (fontIndex + 1) % FONTS.length }

  async function downloadText() {
    const TurndownService = (await import('turndown')).default
    const turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced' })
    const md = turndown.turndown(note?.html || '')
    const blob = new Blob([md], { type: 'text/markdown' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    const name = (autoTitle(note?.text || '') || 'wocus-note').replace(/[^a-zA-Z0-9-_ ]/g, '').replace(/\s+/g, '-').toLowerCase()
    a.download = name + '.md'; a.click()
    URL.revokeObjectURL(a.href)
  }

  async function exportPortable() {
    if (!note || !currentNoteId) return
    const JSZip = (await import('jszip')).default
    const zip = new JSZip()
    const TurndownService = (await import('turndown')).default
    const turndown = new TurndownService({ headingStyle: 'atx', codeBlockStyle: 'fenced' })
    const md = turndown.turndown(note?.html || '')
    zip.file('note.md', md)

    const { getFilesForNote } = await import('./lib/db.js')
    const files = await getFilesForNote(currentNoteId)
    const manifest = []
    for (const f of files) {
      if (f.blob) {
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
    }
    zip.file('manifest.json', JSON.stringify({ noteId: currentNoteId, title: note.title, files: manifest }, null, 2))
    const blob = await zip.generateAsync({ type: 'blob' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    const name = (autoTitle(note?.text || '') || 'wocus-note').replace(/[^a-zA-Z0-9-_ ]/g, '').replace(/\s+/g, '-').toLowerCase()
    a.download = name + '.wocus.zip'
    a.click()
    URL.revokeObjectURL(a.href)
  }

  async function fileToDataUrl(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader()
      reader.readAsDataURL(file)
      reader.onload = () => resolve(reader.result)
      reader.onerror = reject
    })
  }

  async function attachFile(e) {
    const files = Array.from(e.target.files || [])
    if (!files.length || !note || !currentNoteId || !editorApi) { e.target.value = ''; return }

    const editor = editorApi.getEditor()
    for (const file of files) {
      try {
        await insertFile(editor, file, { noteId: currentNoteId, createFile })
      } catch (err) {
        error = err.message || 'Upload failed'
      }
    }
    editor.view.focus()
    e.target.value = ''
  }

  function printText() {
    const content = note?.html || ''
    const win = window.open('', '', 'width=800,height=600')
    win.document.write(`<html><head><title>Wocus</title><style>body{font-family:Georgia,serif;max-width:700px;margin:40px auto;line-height:1.8;padding:0 20px}</style></head><body>${content}</body></html>`)
    win.document.close(); win.focus(); win.print()
  }

  function toggleFullscreen() {
    if (!document.fullscreenElement) document.documentElement.requestFullscreen()
    else document.exitFullscreen()
  }

  function importMarkdown() {
    fileInput?.click()
  }

  async function handleFileImport(e) {
    const file = e.target.files?.[0]
    if (!file) return
    const text = await file.text()
    const html = await markdownToHtml(text)
    if (editorApi) {
      editorApi.setContent(html)
      const div = document.createElement('div')
      div.innerHTML = html
      const plainText = div.textContent || ''
      note.html = html
      note.content = JSON.stringify(editorApi.getJSON())
      updateCounts(plainText)
      queueSave()
    }
    e.target.value = ''
  }

  async function importPortable(e) {
    const file = e.target.files?.[0]
    if (!file) return
    if (!file.name.endsWith('.wocus.zip') && !file.name.endsWith('.zip')) {
      error = 'Please select a .wocus.zip file'
      e.target.value = ''
      return
    }
    const JSZip = (await import('jszip')).default
    const zip = await JSZip.loadAsync(file)
    const manifestFile = zip.file('manifest.json')
    if (!manifestFile) {
      error = 'Invalid portable file: missing manifest.json'
      e.target.value = ''
      return
    }
    const manifest = JSON.parse(await manifestFile.async('text'))
    const noteFile = zip.file('note.md')
    if (!noteFile) {
      error = 'Invalid portable file: missing note.md'
      e.target.value = ''
      return
    }
    const md = await noteFile.async('text')
    const { marked } = await import('marked')
    const html = await marked.parse(md)
    if (editorApi) {
      editorApi.setContent(html)
      const div = document.createElement('div')
      div.innerHTML = html
      const plainText = div.textContent || ''
      // Create a new note for the import
      const { createNote, createFile } = await import('./lib/db.js')
      const newNote = await createNote({
        title: manifest.title || 'Imported Note',
        content: JSON.stringify(editorApi.getJSON()),
        html,
        text: plainText,
      })
      currentNoteId = newNote.id
      note = newNote
      notes = await getAllNotes()
      updateCounts(plainText)
      queueSave()
      // Import attachments
      for (const mf of manifest.files) {
        const zipFile = zip.file(mf.path)
        if (zipFile) {
          const blob = await zipFile.async('blob')
          await createFile({
            noteId: newNote.id,
            name: mf.name,
            type: mf.type,
            size: mf.size,
            blob,
            position: mf.position,
          })
        }
      }
      // Reload note to get updated files
      const reloaded = await getNote(newNote.id)
      if (reloaded) {
        note = reloaded
        loadContent()
      }
    }
    e.target.value = ''
  }

  async function loadTemplates() {
    const db = await getDb()
    const all = await db.getAll('templates')
    templates = all.sort((a, b) => b.createdAt - a.createdAt)
  }

  async function saveTemplate() {
    const name = templateName.trim()
    if (!name || !note) return
    const db = await getDb()
    await db.put('templates', {
      id: Date.now().toString(),
      name,
      content: note.content,
      html: note.html,
      text: note.text,
      createdAt: Date.now()
    })
    templateName = ''
    showTemplateMenu = false
    await loadTemplates()
  }

  async function applyTemplate(t) {
    if (!editorApi) return
    try { editorApi.setContent(JSON.parse(t.content)) } catch { editorApi.setContent(t.html) }
    note.content = t.content
    note.html = t.html
    note.text = t.text
    updateCounts(t.text)
    queueSave()
    showLoadTemplate = false
  }

  async function deleteTemplate(id) {
    const db = await getDb()
    await db.delete('templates', id)
    await loadTemplates()
  }

  function handleKeydown(e) {
    const mod = e.metaKey || e.ctrlKey
    if (mod && e.altKey) {
      switch (e.key) {
        case 'o': e.preventDefault(); organize(); break
        case 'e': e.preventDefault(); cycleTheme(); break
        case 'a': e.preventDefault(); cycleFont(); break
        case 'f': e.preventDefault(); toggleFullscreen(); break
      }
    }
    if (mod && e.key === 's') { e.preventDefault(); downloadText() }
    if (mod && e.key === 'f') { e.preventDefault(); toggleSearch() }
    if (e.key === 'Escape' && searchOpen) { toggleSearch() }
  }

  let typingTimeout = null

  function handleTyping() {
    const tag = document.activeElement?.tagName || ''
    const isInput = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT'
    const inSearch = document.activeElement?.closest('.search-bar')
    if (isInput && !inSearch) {
      uiHidden = true
      clearTimeout(typingTimeout)
      typingTimeout = setTimeout(() => {
        uiHidden = false
      }, 8000)
    }
  }

  function revealSidebar() {
    uiHidden = false
    sidebarCollapsed = false
  }

  function toggleSidebar() {
    uiHidden = false
    sidebarCollapsed = !sidebarCollapsed
  }

  onMount(() => {
    load()
    const darkQuery = window.matchMedia('(prefers-color-scheme: dark)')
    systemPrefersDark = darkQuery.matches
    const onSystemThemeChange = (e) => { systemPrefersDark = e.matches }
    darkQuery.addEventListener('change', onSystemThemeChange)
    document.addEventListener('keydown', handleKeydown)
    document.addEventListener('keydown', handleTyping)
    const revealChrome = (e) => {
      const onChrome = e.target?.closest?.('.icons-top, .icons-bottom-right, .sidebar-reveal, .template-save-popup, .search-bar')
      if (onChrome || e.clientY < 64 || e.clientX > window.innerWidth - 64) {
        chromeShown = true
        clearTimeout(chromeTimer)
        chromeTimer = setTimeout(() => { chromeShown = false }, 2500)
      }
    }
    const handleMouseMove = (e) => {
      revealChrome(e)
      // Don't auto-hide while interacting with the sidebar
      if (e.target?.closest?.('.note-sidebar')) return
      uiHidden = false
      clearTimeout(typingTimeout)
      typingTimeout = setTimeout(() => {
        uiHidden = true
      }, 8000)
    }
    document.addEventListener('mousemove', handleMouseMove)
    document.addEventListener('pointerdown', revealChrome)
    document.addEventListener('wocus-create-page', handleCreatePage)
    document.addEventListener('wocus-navigate-page', handleNavigateToPage)
    document.addEventListener('wocus-pick-file', (e) => {
      if (e.detail?.accept?.startsWith('image/')) attachFileInput?.click()
      else attachFileInput?.click()
    })
    return () => {
      document.removeEventListener('keydown', handleKeydown)
      document.removeEventListener('keydown', handleTyping)
      document.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('pointerdown', revealChrome)
      clearTimeout(chromeTimer)
      document.removeEventListener('wocus-create-page', handleCreatePage)
      document.removeEventListener('wocus-navigate-page', handleNavigateToPage)
      document.removeEventListener('wocus-pick-file', (e) => {
        if (e.detail?.accept?.startsWith('image/')) attachFileInput?.click()
        else attachFileInput?.click()
      })
    }
  })
</script>

{#if !loaded}
  <div class="loading">Loading...</div>
{:else}
  <div class="app-shell" class:font-serif={font === 'serif'} class:font-sans={font === 'sans-serif'} class:sidebar-open={!sidebarCollapsed}>
    {#if error}
      <div class="error-toast">
        <span>{error}</span>
        <button class="dismiss" onclick={() => error = ''}>✕</button>
      </div>
    {/if}

    <NoteSidebar
      {currentNoteId}
      onSelectNote={handleSelectNote}
      onDeleteNote={handleDeleteNote}
      onRefreshReady={(fn) => { refreshSidebar = fn }}
      collapsed={sidebarCollapsed || uiHidden}
      showReveal={chromeShown}
      ontoggle={toggleSidebar}
      onReveal={revealSidebar}
    />

<section class="main-content"><article class="editor-wrap">
        <div class:editor-hidden={markdownView}>
          <Editor onUpdate={handleUpdate} onReady={handleReady} noteId={currentNoteId} createFileFn={createFile} />
        </div>
        {#if markdownView}
          <div class="markdown-preview">{@html markdownSource}</div>
        {/if}
      {#if noteTags.length > 0}
          <div class="tags-bar">
            {#each noteTags as tag}
              <span class="tag">{tag}</span>
            {/each}
          </div>
        {/if}
      </article></section>

{#if chromeShown && !uiHidden}
     <div class="icons-top">
        <button class="icon-btn" onclick={toggleSearch} title="Search (⌘F)" data-tip="Search (⌘F)">
          <i class="fa-solid fa-magnifying-glass"></i>
        </button>
        <button class="icon-btn" onclick={toggleVoice} title={listening ? 'Stop listening' : 'Voice input'} data-tip={listening ? 'Stop listening' : 'Voice input'}>
          <i class="fa-solid fa-microphone" class:fa-beat-fade={listening} style={listening ? 'color:var(--accent)' : ''}></i>
        </button>
        <button class="icon-btn" onclick={organize} disabled={organizing} title="Organize with AI (⌘⌥O)" data-tip="Organize with AI (⌘⌥O)">
          <i class="fa-solid fa-folder-tree"></i>
        </button>
        <button class="icon-btn" onclick={() => kanbanOpen = true} title="Kanban board" data-tip="Kanban board">
          <i class="fa-solid fa-columns"></i>
        </button>
        <button class="icon-btn" onclick={() => attachFileInput?.click()} title="Attach file" data-tip="Attach file">
          <i class="fa-solid fa-paperclip"></i>
        </button>
        <button class="icon-btn" onclick={importMarkdown} title="Import Markdown" data-tip="Import Markdown">
          <i class="fa-solid fa-file-import"></i>
        </button>
        <button class="icon-btn" onclick={toggleMarkdownView} title={markdownView ? 'Exit markdown view' : 'Markdown source'} data-tip={markdownView ? 'Exit markdown view' : 'Markdown source'}>
          <i class="fa-brands fa-markdown"></i>
        </button>
        <button class="icon-btn" onclick={() => { templateName = ''; showTemplateMenu = !showTemplateMenu }} title="Save as template" data-tip="Save as template">
          <i class="fa-regular fa-floppy-disk"></i>
        </button>
        <button class="icon-btn" onclick={() => settingsOpen = true} title="Settings" data-tip="Settings">
          <i class="fa-solid fa-gear"></i>
        </button>
        <button class="icon-btn" onclick={cycleTheme} title={`Theme: ${theme} (⌘⌥E)`} data-tip={`Theme: ${theme} (⌘⌥E)`}>
          <i class="fa-solid fa-circle-half-stroke"></i>
        </button>
        <button class="icon-btn" onclick={cycleFont} title="Font (⌘⌥A)" data-tip="Font (⌘⌥A)">
          <i class="fa-solid fa-font"></i>
        </button>
        <button class="icon-btn" onclick={downloadText} title="Download Markdown (⌘S)" data-tip="Download Markdown (⌘S)">
          <i class="fa-solid fa-file-export"></i>
        </button>
        <button class="icon-btn" onclick={exportPortable} title="Export portable (with attachments)" data-tip="Export portable (with attachments)">
          <i class="fa-solid fa-box-archive"></i>
        </button>
        <input type="file" accept=".zip" bind:this={portableInput} onchange={importPortable} style="display:none" />
        <button class="icon-btn" onclick={() => portableInput?.click()} title="Import portable (.wocus.zip)" data-tip="Import portable (.wocus.zip)">
          <i class="fa-solid fa-box-open"></i>
        </button>
        <button class="icon-btn" onclick={printText} title="Print (⌘P)" data-tip="Print (⌘P)">
          <i class="fa-solid fa-print"></i>
        </button>
        <button class="icon-btn" onclick={toggleFullscreen} title="Fullscreen (⌘⌥F)" data-tip="Fullscreen (⌘⌥F)">
          <i class="fa-solid fa-expand"></i>
        </button>
      </div>
      <input type="file" accept=".md,.markdown" bind:this={fileInput} onchange={handleFileImport} style="display:none" />
      <input type="file" bind:this={attachFileInput} onchange={attachFile} style="display:none" />
      <input type="file" accept=".zip" bind:this={portableInput} onchange={importPortable} style="display:none" />
      {#if showTemplateMenu}
        <div class="template-save-popup">
          <input type="text" bind:value={templateName} placeholder="Template name..." onkeydown={(e) => e.key === 'Enter' && saveTemplate()} />
          <button class="icon-btn" onclick={saveTemplate} title="Save"><i class="fa-solid fa-check"></i></button>
        </div>
      {/if}
      {/if}

     {#if !uiHidden && searchOpen}
     <div class="search-bar">
       <input
         type="text"
         bind:value={searchQuery}
         bind:this={searchInputEl}
         oninput={doSearch}
         onkeydown={(e) => { if (e.key === 'Enter') { e.shiftKey ? prevMatch() : nextMatch() } }}
         placeholder="Search..."
       />
       {#if searchMatches.length > 0}
         <span class="search-count">{searchIndex + 1}/{searchMatches.length}</span>
       {:else if searchQuery}
         <span class="search-count no-matches">No matches</span>
       {/if}
       <button class="search-nav" onclick={prevMatch} disabled={searchMatches.length === 0} title="Previous (Shift+Enter)">
         <i class="fa-solid fa-chevron-up"></i>
       </button>
       <button class="search-nav" onclick={nextMatch} disabled={searchMatches.length === 0} title="Next (Enter)">
         <i class="fa-solid fa-chevron-down"></i>
       </button>
        <button class="search-close" onclick={toggleSearch}>✕</button>
      </div>
      {#if searchQuery && globalSearchResults.length > 0}
        <div class="global-search-results">
          {#each globalSearchResults as r (r.noteId)}
            <button class="global-search-item" onclick={() => { handleSelectNote(r.noteId); toggleSearch() }}>
              <span class="gs-icon">{r.icon}</span>
              <div class="gs-info">
                <span class="gs-title">{r.title}</span>
                {#if r.snippet}
                  <span class="gs-snippet">{r.snippet}</span>
                {:else}
                  <span class="gs-snippet gs-title-only">Title match</span>
                {/if}
              </div>
            </button>
          {/each}
        </div>
      {/if}
      {/if}

      {#if !uiHidden && listening}
     <div class="voice-indicator">
       <i class="fa-solid fa-microphone" class:fa-beat-fade={true} style="color:var(--accent)"></i>
       {#if interimText}
         <span class="voice-interim">{interimText}</span>
       {:else}
         <span class="voice-hint">Listening...</span>
       {/if}
     </div>
     {/if}

     {#if !uiHidden}
     <div class="word-count">{charCount} / {wordCount}</div>
     {/if}

     <div class="icons-bottom-right">
       {#if chromeShown && !uiHidden}
         <button class="icon-btn" onclick={() => helpOpen = true} title="Help" data-tip="Help">
           <i class="fa-regular fa-circle-question"></i>
         </button>
         <button class="icon-btn" onclick={() => aboutOpen = true} title="About" data-tip="About">
           <i class="fa-solid fa-circle-info"></i>
         </button>
       {/if}
     </div>

     {#if !uiHidden && headingElements.length > 0}
        <Sidebar headings={headingElements} onNavigate={handleNavigate} />
     {/if}

<KanbanBoard open={kanbanOpen} contentJson={note?.content || ''} onUpdateTodos={handleUpdateTodos} onclose={() => kanbanOpen = false} />
      {#if headingElements.length > 1}
        <SmartLinks noteText={note?.text || ''} {headingElements} />
      {/if}
      <Backlinks {notes} currentNoteId={currentNoteId} onSelectNote={handleSelectNote} />
      <SettingsModal open={settingsOpen} onclose={() => settingsOpen = false} />
      <HelpModal open={helpOpen} onclose={() => helpOpen = false} />
      <AboutModal open={aboutOpen} onclose={() => aboutOpen = false} />
      <ChatPanel
        hidden={uiHidden}
        apiEndpoint={s.apiEndpoint}
        apiKey={s.apiKey}
        modelName={s.modelName}
        noteText={note?.text || ''}
        onOrganize={organize}
        onApply={handleApplySuggestion}
        onError={(msg) => error = msg}
        appState={{
          theme: resolvedTheme,
          font,
          wordCount,
          totalNotes: notes.length
        }}
        onCommand={(cmd) => {
          switch (cmd.action) {
            case 'setTheme':
              { const idx = THEMES.indexOf(cmd.value)
                if (idx !== -1) { themeIndex = idx; s.themeMode = cmd.value; s.save() } }
              break
            case 'setFont':
              { const idx = FONTS.indexOf(cmd.value)
                if (idx !== -1) fontIndex = idx }
              break
            case 'navigate':
              handleSelectNote(cmd.value)
              break
            case 'createNote':
              if (cmd.content) {
                // Create note with initial AI-generated content
                import('marked').then(({ marked }) => marked.parse(cmd.content)).then(html => {
                  const div = document.createElement('div')
                  div.innerHTML = html
                  const text = div.textContent || ''
                  createNote({ title: cmd.title || 'Untitled', html, text, content: html }).then(n => {
                    notes = [...notes, n]
                    handleSelectNote(n.id)
                  })
                })
              } else {
                createNote({ title: cmd.title || 'Untitled' }).then(n => {
                  notes = [...notes, n]
                  handleSelectNote(n.id)
                })
              }
              break
            case 'updateNote':
              { const n = notes.find(x => x.id === cmd.noteId)
                if (n && cmd.content) {
                  if (cmd.replace) {
                    // Multi-line update: convert markdown, replace entire note content
                    import('marked').then(({ marked }) => marked.parse(cmd.content)).then(html => {
                      createNote({ title: n.title, html, text: cmd.content, content: html, icon: n.icon }).then(updated => {
                        Object.assign(n, updated)
                        notes = [...notes]
                        handleSelectNote(n.id)
                      })
                    })
                  } else {
                    // Single-line append
                    n.text = cmd.content; saveNote(n); handleSelectNote(n.id)
                  }
                } }
              break
            case 'deleteNote':
              { const idx = notes.findIndex(x => x.id === cmd.noteId)
                if (idx !== -1) {
                  const id = notes[idx].id
                  deleteNote(id).then(() => {
                    notes = notes.filter(x => x.id !== id)
                    if (currentNoteId === id) {
                      const next = notes[0]
                      if (next) handleSelectNote(next.id)
                      else { currentNoteId = null; note = null }
                    }
                  })
                } }
              break
            case 'setIcon':
              { const n = notes.find(x => x.id === cmd.noteId)
                if (n && cmd.icon) { n.icon = cmd.icon; saveNote(n); notes = [...notes] } }
              break
            case 'appendToNote':
              if (cmd.content && editorApi) {
                import('marked').then(({ marked }) =>
                  marked.parse(cmd.content)
                ).then(html => {
                  const editor = editorApi.getEditor()
                  editor.chain().focus().insertContent('\n' + html).run()
                  const htmlContent = editorApi.getHTML()
                  const jsonContent = editorApi.getJSON()
                  const plainText = editorApi.getText()
                  note.html = htmlContent
                  note.content = JSON.stringify(jsonContent)
                  note.text = plainText
                  updateCounts(plainText)
                  queueSave()
                })
              }
              break
            case 'setSetting':
              { const allowed = ['typingSound', 'linkAnalysis', 'autoOrganize', 'aiEnabled']
                if (allowed.includes(cmd.key)) {
                  s[cmd.key] = cmd.value === 'true' || cmd.value === 'on' || cmd.value === '1'
                  s.save()
                }
              }
              break
          }
        }}
      />
  </div>
{/if}

<style>
  .loading {
    display: flex; align-items: center; justify-content: center;
    height: 100vh; color: var(--muted); font-family: 'Roboto Mono', monospace;
  }
  .app-shell {
    height: 100vh; height: 100dvh; overflow-y: scroll;
    background: var(--bg); color: var(--fg);
    transition: background 0.3s, color 0.3s, padding-left 0.25s ease;
    padding: 50px 80px;
    font-family: 'Roboto Mono', monospace;
  }
  .app-shell.font-serif { font-family: 'Roboto Slab', Georgia, serif; }
  .app-shell.font-sans { font-family: Roboto, Arial, Helvetica, sans-serif; }
  .app-shell.sidebar-open { padding-left: 340px; }
  .main-content { max-width: 800px; margin: auto; line-height: 1.8; font-size: 16px; }
  .editor-wrap { min-height: 80vh; }

  .error-toast {
    position: fixed; top: 16px; left: 50%; transform: translateX(-50%);
    display: flex; align-items: center; gap: 8px;
    padding: 10px 16px; background: var(--error-bg);
    border: 1px solid var(--error-color); border-radius: 8px;
    font-size: 0.85em; color: var(--error-color); z-index: 100;
    max-width: 500px;
  }
  .dismiss { background: none; border: none; cursor: pointer; color: inherit; font-size: 1em; padding: 2px; }

.icon-btn {
    display: flex; align-items: center; justify-content: center;
    width: 32px; height: 32px; padding: 0;
    border: none; background: none; cursor: pointer;
    color: var(--muted); transition: color 0.15s, opacity 0.3s;
    font-size: 16px;
    position: relative;
}
.icon-btn:hover { color: var(--fg); }
.icon-btn:disabled { opacity: 0.25; cursor: default; }
.icon-btn i { pointer-events: none; }
.icon-btn[data-tip]:hover::after {
    content: attr(data-tip);
    position: absolute; right: 40px; top: 50%;
    transform: translateY(-50%);
    background: var(--surface); border: 1px solid var(--border);
    color: var(--fg); padding: 4px 10px; border-radius: 6px;
    font-size: 0.72em; font-family: 'Roboto Mono', monospace;
    white-space: nowrap; z-index: 100; pointer-events: none;
    box-shadow: 0 2px 12px rgba(0,0,0,0.12);
}


.icons-top {
    position: fixed;
    top: 16px;
    right: 16px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    z-index: 50;
    transition: opacity 0.3s ease, transform 0.3s ease;
    opacity: 1;
    transform: translateY(0);
}

.icons-bottom-right {
    position: fixed;
    bottom: 16px;
    right: 16px;
    display: flex;
    flex-direction: column;
    gap: 4px;
    z-index: 50;
    transition: opacity 0.3s ease, transform 0.3s ease;
    opacity: 1;
    transform: translateY(0);
}

.word-count {
    position: fixed;
    bottom: 16px;
    left: 16px;
    font-size: 0.75em;
    color: var(--muted);
    z-index: 50;
    font-family: 'Roboto Mono', monospace;
    transition: opacity 0.3s ease, transform 0.3s ease;
    opacity: 1;
    transform: translateY(0);
}

.search-bar {
    position: fixed;
    top: 16px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
    z-index: 60;
    transition: opacity 0.3s ease, transform 0.3s ease;
    opacity: 1;
}
.search-bar input {
    border: none; background: none; outline: none;
    color: var(--fg); font-size: 0.85em; width: 180px;
    font-family: inherit;
}
.search-count { font-size: 0.75em; color: var(--muted); white-space: nowrap; }
.search-count.no-matches { color: var(--error-color); }
.search-nav, .search-close {
    background: none; border: none; cursor: pointer;
    color: var(--muted); padding: 2px 4px; font-size: 0.85em;
}
.search-nav:hover, .search-close:hover { color: var(--fg); }
.search-nav:disabled { opacity: 0.25; cursor: default; }

.global-search-results {
    position: fixed; top: 48px; right: 80px; width: 340px;
    max-height: 300px; overflow-y: auto;
    background: var(--surface); border: 1px solid var(--border);
    border-radius: 8px; box-shadow: 0 4px 20px rgba(0,0,0,0.12);
    z-index: 200; padding: 4px;
}
.global-search-item {
    display: flex; align-items: center; gap: 8px;
    width: 100%; padding: 6px 8px; border: none; background: none;
    border-radius: 5px; cursor: pointer; text-align: left;
    font-family: inherit; transition: background 0.1s;
}
.global-search-item:hover { background: var(--hover); }
.global-search-item .gs-icon { font-size: 0.9em; flex-shrink: 0; }
.global-search-item .gs-info { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 1px; }
.global-search-item .gs-title { font-size: 0.8em; font-weight: 500; color: var(--fg); overflow: hidden; text-overflow: ellipsis; }
.global-search-item .gs-snippet { font-size: 0.7em; color: var(--muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.global-search-item .gs-snippet.gs-title-only { font-style: italic; }

.voice-indicator {
    position: fixed;
    bottom: 48px;
    left: 50%;
    transform: translateX(-50%);
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 12px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
    z-index: 60;
    transition: opacity 0.3s ease, transform 0.3s ease;
    opacity: 1;
}
.voice-interim { font-size: 0.8em; color: var(--muted); font-style: italic; }
.voice-hint { font-size: 0.8em; color: var(--accent); }

.template-save-popup {
    position: fixed;
    top: 16px;
    right: 56px;
    display: flex;
    align-items: center;
    gap: 6px;
    padding: 6px 10px;
    background: var(--surface);
    border: 1px solid var(--border);
    border-radius: 8px;
    z-index: 55;
}
.tags-bar {
    display: flex;
    flex-wrap: wrap;
    gap: 6px;
    margin-top: 12px;
  }
  .tag {
    display: inline-block;
    padding: 3px 10px;
    background: var(--accent);
    color: #fff;
    font-size: 0.75em;
    border-radius: 100px;
    font-weight: 500;
  }

  .template-save-popup input {
    border: none; background: none; outline: none;
    color: var(--fg); font-size: 0.85em; width: 160px;
    font-family: inherit;
}



.editor-hidden { display: none; }

.markdown-preview {
    width: 100%;
    min-height: 70vh;
    padding: 1rem;
    background: var(--bg);
    color: var(--fg);
    font-size: 1em;
    line-height: 1.8;
    outline: none;
}
:global(.markdown-preview) h1 { font-size: 2em; font-weight: 700; margin: 1.2em 0 0.5em; }
:global(.markdown-preview) h2 { font-size: 1.5em; font-weight: 600; margin: 1em 0 0.4em; }
:global(.markdown-preview) h3 { font-size: 1.2em; font-weight: 600; margin: 0.8em 0 0.3em; }
:global(.markdown-preview) p { margin: 0.5em 0; }
:global(.markdown-preview) ul, :global(.markdown-preview) ol { padding-left: 1.5em; }
:global(.markdown-preview) pre {
    background: var(--code-bg); border-radius: 4px;
    padding: 1em; overflow-x: auto; margin: 0.5em 0;
}
:global(.markdown-preview) code { font-size: 0.9em; }
:global(.markdown-preview) blockquote {
    border-left: 3px solid var(--accent); padding-left: 1em; margin: 0.5em 0; color: var(--muted);
}
:global(.markdown-preview) hr { border: none; border-top: 1px solid var(--border); margin: 1.5em 0; }
:global(.markdown-preview) a { color: var(--accent); text-decoration: underline; }

:global(.ui-hidden) .icons-top,
:global(.ui-hidden) .icons-bottom-right,
:global(.ui-hidden) .search-bar,
:global(.ui-hidden) .voice-indicator,
:global(.ui-hidden) .word-count {
    opacity: 0;
    transform: translateY(-10px);
    pointer-events: none;
}

@media (hover: none) {
  .icon-btn[data-tip]:hover::after { display: none; }
}

@media (max-width: 768px) {
  .app-shell { padding: 64px 16px 72px; }
  .app-shell.sidebar-open { padding-left: 16px; }
  .main-content { font-size: 17px; line-height: 1.7; }
  .icons-top {
    top: 0; left: 56px; right: 0; height: 48px;
    flex-direction: row; align-items: center; gap: 2px;
    overflow-x: auto; padding: 0 8px;
    background: var(--bg); scrollbar-width: none;
  }
  .icons-top::-webkit-scrollbar { display: none; }
  .icons-top :global(.icon-btn) { flex-shrink: 0; width: 40px; height: 40px; }
  .icons-bottom-right { bottom: 84px; right: 12px; flex-direction: row; }
  .word-count { left: 12px; bottom: 12px; }
  .search-bar { top: 56px; width: calc(100vw - 24px); }
  .search-bar input { flex: 1; min-width: 0; }
  .global-search-results { max-width: calc(100vw - 24px); }
  .template-save-popup { top: 56px; right: 12px; }
  .voice-indicator { max-width: calc(100vw - 24px); }
}
</style>
