// Shared file-upload helpers for the editor.
// Files are stored in IndexedDB (db.js `files` store) as blobs and embedded
// in the note via FileNode. Large files keep a blob object-URL preview and a
// lazy "load" button instead of bloating the note JSON with a data URL.

import { TextSelection } from '@tiptap/pm/state'

const SIZE_LIMIT = 15 * 1024 * 1024 // 15 MB per attachment
const DATA_URL_LIMIT = 1.5 * 1024 * 1024 // embed data URL only for small files

export const UPLOAD_SIZE_LIMIT = SIZE_LIMIT

export function formatFileSize(bytes) {
  if (!bytes || bytes <= 0) return '0 B'
  const units = ['B', 'KB', 'MB', 'GB']
  let i = 0
  let n = bytes
  while (n >= 1024 && i < units.length - 1) { n /= 1024; i++ }
  const rounded = n >= 10 || i === 0 ? Math.round(n) : Math.round(n * 10) / 10
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)} ${units[i]}`
}

export function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(reader.result)
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(file)
  })
}

/**
 * Read a File and insert it into the editor as a `fileBlock` node.
 * Returns true on success, or throws with a user-friendly message.
 */
export async function insertFile(editor, file, { noteId, createFile } = {}) {
  if (!file) return false
  if (file.size > SIZE_LIMIT) {
    throw new Error(`"${file.name}" is too large (${formatFileSize(file.size)}). Limit is ${formatFileSize(SIZE_LIMIT)}.`)
  }

  const type = file.type || 'application/octet-stream'
  const isImage = type.startsWith('image/')

  // Small files: embed a data URL directly so the file travels inside the note.
  let dataUrl = ''
  if (file.size <= DATA_URL_LIMIT) {
    try { dataUrl = await fileToDataUrl(file) } catch { dataUrl = '' }
  }

  // Always also store the raw blob in IndexedDB keyed to the note.
  let fileId = null
  if (createFile && noteId) {
    try {
      const arrayBuffer = await file.arrayBuffer()
      const blob = new Blob([arrayBuffer], { type })
      const rec = await createFile({
        noteId,
        name: file.name,
        type,
        size: file.size,
        blob,
        position: Date.now(),
      })
      fileId = rec.id
    } catch (e) {
      // IndexedDB write failed — surface error but don't block insertion
      window.dispatchEvent(new CustomEvent('wocus-upload-error', {
        detail: { message: `Failed to store "${file.name}" locally: ${e.message}. File embedded in note only.` }
      }))
      // Continue without fileId — file will be embedded as data URL if small enough
    }
  }

  editor
    .chain()
    .focus()
    .insertContent({
      type: 'fileBlock',
      attrs: {
        dataUrl,
        name: file.name,
        type,
        size: file.size,
        fileId,
        isImage,
      },
    }, { updateSelection: false })
    .run()
  // Collapse the cursor to just after the inserted node. Without this,
  // insertContent leaves the inserted range selected and the next keystroke
  // replaces (deletes) the attachment — reproduced in browser E2E.
  // (TextSelection.near at doc end throws in this PM version — avoid it.)
  try {
    let foundPos = null
    let foundSize = 0
    editor.state.doc.descendants((n, pos) => {
      if (foundPos === null && n.type.name === 'fileBlock'
          && n.attrs.name === file.name
          && (n.attrs.fileId || null) === (fileId || null)) {
        foundPos = pos
        foundSize = n.nodeSize
      }
    })
    if (foundPos !== null) {
      const afterPos = foundPos + foundSize
      const next = editor.state.doc.nodeAt(afterPos)
      let cursor
      if (next && next.isTextblock) {
        cursor = afterPos + 1
      } else {
        editor.view.dispatch(
          editor.state.tr.insert(afterPos, editor.schema.nodes.paragraph.create())
        )
        cursor = afterPos + 1
      }
      editor.view.dispatch(
        editor.state.tr.setSelection(TextSelection.create(editor.state.doc, cursor))
      )
      editor.view.focus()
    }
  } catch {}
  // Ensure the note is re-serialized/saved after insertion.
  editor.view.dispatch(editor.state.tr.setMeta('wocus-file-insert', true))
  return true
}

/** Handle paste/drop events: extract image/file items and insert them. */
export function handleFilesTransfer(event, editor, opts) {
  const dt = event.dataTransfer || event.clipboardData
  if (!dt) return false
  const files = []
  if (dt.files && dt.files.length) {
    for (const f of Array.from(dt.files)) files.push(f)
  } else if (dt.items) {
    for (const item of Array.from(dt.items)) {
      if (item.kind === 'file') {
        const f = item.getAsFile()
        if (f) files.push(f)
      }
    }
  }
  // Ignore plain-text-only transfers (let ProseMirror handle those normally).
  const hasNonText = files.some(f => f.type && !f.type.startsWith('text/')) ||
    (files.length > 0 && !(dt.types && dt.types.includes('text/plain') && files.length === 1 && files[0].type === ''))
  if (files.length === 0 || !hasNonText) return false

  event.preventDefault()
  // Insert files sequentially (async, but we return true immediately to signal we handled it)
  for (const f of files) {
    insertFile(editor, f, opts).catch(e => {
      window.dispatchEvent(new CustomEvent('wocus-upload-error', { detail: { message: e.message } }))
    })
  }
  return true
}
