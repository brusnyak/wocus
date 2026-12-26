import { Node } from '@tiptap/core'
import { getFile, deleteFile } from './db.js'
import { formatFileSize } from './upload.js'

// CSS for the file-card node view (injected once).
const STYLE_ID = 'wocus-file-node-styles'
function ensureStyles() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return
  const css = `
.wocus-file-card{display:flex;align-items:center;gap:10px;padding:10px 12px;margin:8px 0;
  border:1px solid var(--border);border-radius:10px;background:var(--surface);max-width:600px;
  box-shadow:var(--shadow-sm);transition:transform 0.1s,box-shadow 0.2s,border-color 0.2s;}
.wocus-file-card:hover{border-color:var(--border-strong);box-shadow:var(--shadow);}
.wocus-file-card .wfc-icon{font-size:22px;line-height:1;flex:none}
.wocus-file-card .wfc-meta{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}
.wocus-file-card .wfc-name{font-weight:600;font-size:0.9em;color:var(--fg);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.wocus-file-card .wfc-sub{font-size:0.72em;color:var(--muted)}
.wocus-file-card .wfc-actions{display:flex;gap:6px;flex:none}
.wocus-file-card button{border:1px solid var(--border);background:transparent;color:var(--accent);
  border-radius:6px;padding:4px 10px;font-size:0.78em;cursor:pointer;font:inherit}
.wocus-file-card button:hover{background:color-mix(in srgb,var(--accent) 10%,transparent);border-color:var(--accent)}
.wocus-file-imgwrap{margin:8px 0;max-width:100%;border-radius:8px;overflow:hidden;border:1px solid var(--border);background:var(--bg)}
.wocus-file-imgwrap > img{max-width:100%;height:auto;display:block;border-radius:6px;border:1px solid var(--border);cursor:pointer;transition:transform 0.2s}
.wocus-file-imgwrap > img:hover{transform:scale(1.02)}
.wocus-file-imgwrap .wocus-file-card{margin-top:6px}
`
  const tag = document.createElement('style')
  tag.id = STYLE_ID
  tag.textContent = css
  document.head.appendChild(tag)
}

function iconFor(type, name) {
  const t = (type || '').toLowerCase()
  const n = (name || '').toLowerCase()
  if (t.startsWith('image/')) return '🖼️'
  if (t === 'application/pdf') return '📕'
  if (t.includes('zip') || t.includes('compressed') || /\.(zip|rar|7z|tar|gz)$/.test(n)) return '🗜️'
  if (t.startsWith('audio/')) return '🎵'
  if (t.startsWith('video/')) return '🎬'
  if (t.startsWith('text/') || /\.(txt|md|csv|log)$/.test(n)) return '📃'
  if (t.includes('sheet') || t.includes('excel') || /\.(xlsx?|ods)$/.test(n)) return '📊'
  if (t.includes('document') || t.includes('word') || /\.(docx?|odt|rtf|pptx?)$/.test(n)) return '📘'
  if (/\.(js|ts|json|html|css|py|java|c|cpp|go|rs|sh|yml|yaml)$/.test(n)) return '💻'
  return '📎'
}

function triggerDownload(url, name) {
  const a = document.createElement('a')
  a.href = url
  a.download = name || 'download'
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
}

async function resolveBlobUrl(fileId) {
  const rec = await getFile(fileId)
  if (!rec || !rec.blob) throw new Error('File not found in storage')
  return URL.createObjectURL(rec.blob)
}

/* Convert a data: URL to a blob: URL synchronously. Chrome refuses top-level
 * window.open() navigation to many data: URLs (returns null) — blob URLs open
 * reliably and keep the popup within the user gesture. */
function openableUrl(url) {
  if (!url || !url.startsWith('data:')) return url
  try {
    const comma = url.indexOf(',')
    const meta = url.slice(5, comma)
    const mime = meta.split(';')[0] || 'application/octet-stream'
    const isB64 = meta.includes(';base64')
    const raw = url.slice(comma + 1)
    const bin = isB64 ? atob(raw) : decodeURIComponent(raw)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    return URL.createObjectURL(new Blob([bytes], { type: mime }))
  } catch {
    return url
  }
}

function openInNewTab(url) {
  const opened = window.open(openableUrl(url), '_blank', 'noopener')
  if (!opened) {
    // Popup blocked fallback: trigger a download so the user still gets the file.
    triggerDownload(url, 'wocus-file')
  }
}

/* Full-screen in-app image viewer. "Open image" must VIEW, not download or
 * spawn a tab competing with the Download button (owner feedback). */
function showLightbox(url, name) {
  document.querySelector('.wocus-lightbox')?.remove()
  const overlay = document.createElement('div')
  overlay.className = 'wocus-lightbox'
  overlay.style.cssText = 'position:fixed;inset:0;z-index:400;background:rgba(0,0,0,0.88);display:flex;align-items:center;justify-content:center;cursor:zoom-out;'
  const img = document.createElement('img')
  img.src = url
  img.alt = name || ''
  img.style.cssText = 'max-width:92vw;max-height:92vh;object-fit:contain;border-radius:6px;'
  overlay.appendChild(img)
  if (name) {
    const caption = document.createElement('div')
    caption.textContent = name
    caption.style.cssText = 'position:absolute;left:0;right:0;bottom:18px;text-align:center;color:#fff;font-size:13px;font-family:system-ui,sans-serif;pointer-events:none;'
    overlay.appendChild(caption)
  }
  const closeBtn = document.createElement('button')
  closeBtn.type = 'button'
  closeBtn.textContent = '✕'
  closeBtn.title = 'Close (Esc)'
  closeBtn.style.cssText = 'position:absolute;top:14px;right:16px;background:rgba(255,255,255,0.12);border:1px solid rgba(255,255,255,0.35);color:#fff;border-radius:6px;padding:6px 12px;cursor:pointer;font-size:14px;'
  overlay.appendChild(closeBtn)
  const close = () => {
    overlay.remove()
    document.removeEventListener('keydown', onKey)
  }
  const onKey = (e) => { if (e.key === 'Escape') close() }
  overlay.addEventListener('click', close)
  document.addEventListener('keydown', onKey)
  document.body.appendChild(overlay)
}

export const FileNode = Node.create({
  name: 'fileBlock',
  group: 'block',
  inline: false,
  // Not selectable: a NodeSelection on this node made Chrome render all card
  // text invisible (PM hideselection/::selection interaction, reproduced in
  // browser screenshots). Removal happens via the card's ✕ button instead.
  selectable: false,
  addAttributes() {
    return {
      dataUrl: { default: '' },
      name: { default: 'untitled' },
      type: { default: 'application/octet-stream' },
      size: { default: 0 },
      fileId: { default: null },
      isImage: { default: false },
    }
  },
  parseHTML() {
    return [
      {
        tag: 'img[data-file-block]',
        getAttrs: (el) => ({
          dataUrl: el.getAttribute('src') || '',
          name: el.getAttribute('alt') || 'untitled',
          type: 'image/png',
          isImage: true,
          size: 0,
        }),
      },
      {
        tag: 'div[data-file-block]',
        getAttrs: (el) => {
          const img = el.querySelector('img[data-file-block]')
          const link = el.querySelector('a[data-file-block]')
          if (img) {
            return {
              dataUrl: img.getAttribute('src') || '',
              name: img.getAttribute('alt') || 'untitled',
              type: 'image/png',
              isImage: true,
              size: parseInt(img.getAttribute('data-size') || '0', 10) || 0,
              fileId: parseInt(img.getAttribute('data-file-id') || '0', 10) || null,
            }
          }
          if (link) {
            return {
              dataUrl: link.getAttribute('href') === '#' ? '' : (link.getAttribute('href') || ''),
              name: link.getAttribute('data-name') || link.getAttribute('download') ||
                (link.textContent || '').trim().replace(/^📎\s*/, '') || 'untitled',
              type: link.getAttribute('data-type') || 'application/octet-stream',
              size: parseInt(link.getAttribute('data-size') || '0', 10) || 0,
              fileId: parseInt(link.getAttribute('data-file-id') || '0', 10) || null,
              isImage: link.getAttribute('data-image') === 'true',
            }
          }
          return {}
        },
      },
      {
        tag: 'a[data-file-block]',
        getAttrs: (el) => ({
          dataUrl: el.getAttribute('href') === '#' ? '' : (el.getAttribute('href') || ''),
          name: el.getAttribute('data-name') || el.getAttribute('download') ||
            (el.textContent || '').trim().replace(/^📎\s*/, '') || 'untitled',
          type: el.getAttribute('data-type') || 'application/octet-stream',
          size: parseInt(el.getAttribute('data-size') || '0', 10) || 0,
          fileId: parseInt(el.getAttribute('data-file-id') || '0', 10) || null,
          isImage: el.getAttribute('data-image') === 'true',
        }),
      },
    ]
  },
  renderHTML({ HTMLAttributes }) {
    const { dataUrl, name, type, size, fileId, isImage } = HTMLAttributes
    const attrs = {
      'data-file-block': '',
      'data-name': name,
      'data-type': type,
      'data-size': String(size || 0),
    }
    if (fileId) attrs['data-file-id'] = String(fileId)
    if (isImage && dataUrl) {
      return ['div', { 'data-file-block': '' },
        ['img', { ...attrs, src: dataUrl, alt: name, style: 'max-width:100%;height:auto;display:block;' }],
      ]
    }
    return ['div', { 'data-file-block': '' },
      ['a', { ...attrs, href: dataUrl || '#', download: name, 'data-image': isImage ? 'true' : 'false' }, `📎 ${name}`],
    ]
  },
  addNodeView() {
    ensureStyles()
    return ({ node, editor, getPos }) => {
      let currentUrl = node.attrs.dataUrl || ''
      let objectUrl = null

      const build = () => {
        const { name, type, size, fileId, isImage } = node.attrs
        const wrap = document.createElement('div')
        wrap.setAttribute('data-file-block', '')
        wrap.className = isImage ? 'wocus-file-imgwrap' : ''
        if (isImage && currentUrl) {
          const img = document.createElement('img')
          img.src = currentUrl
          img.alt = name
          img.onclick = (e) => { e.stopPropagation(); showLightbox(currentUrl, name) }
          wrap.appendChild(img)
        }

        const card = document.createElement('div')
        card.className = 'wocus-file-card'
        // Keep editor focus when interacting with card controls: without this,
        // mousedown blurs the editor and following keystrokes are lost.
        card.addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault() })

        const icon = document.createElement('span')
        icon.className = 'wfc-icon'
        icon.textContent = iconFor(type, name)
        card.appendChild(icon)

        const meta = document.createElement('div')
        meta.className = 'wfc-meta'
        const nm = document.createElement('span')
        nm.className = 'wfc-name'
        nm.textContent = name
        const sub = document.createElement('span')
        sub.className = 'wfc-sub'
        const parts = []
        if (size) parts.push(formatFileSize(size))
        const ext = (name.split('.').pop() || '').toUpperCase()
        if (ext && ext.length <= 5) parts.push(ext)
        if (!currentUrl && fileId) parts.push('stored locally — click Load')
        sub.textContent = parts.join(' · ')
        meta.appendChild(nm)
        meta.appendChild(sub)
        card.appendChild(meta)

        const actions = document.createElement('div')
        actions.className = 'wfc-actions'

        if (!currentUrl && fileId) {
          const loadBtn = document.createElement('button')
          loadBtn.type = 'button'
          loadBtn.textContent = 'Load'
          loadBtn.onclick = async () => {
            loadBtn.disabled = true
            try {
              const blobUrl = await resolveBlobUrl(fileId)
              objectUrl = blobUrl
              currentUrl = blobUrl
              // Do NOT persist blob: URL to document — only data URLs are portable
              renderInto()
            } catch (e) {
              loadBtn.disabled = false
              sub.textContent = 'File missing from storage'
            }
          }
        } else if (currentUrl) {
          const openBtn = document.createElement('button')
          openBtn.type = 'button'
          openBtn.textContent = isImage ? 'Open image' : 'Open'
          openBtn.onclick = async () => {
            let url = currentUrl
            if (!url.startsWith('data:') && fileId) {
              try { url = await resolveBlobUrl(fileId) } catch {}
            }
            if (isImage) showLightbox(url, name)
            else openInNewTab(url)
          }
          actions.appendChild(openBtn)

          const dlBtn = document.createElement('button')
          dlBtn.type = 'button'
          dlBtn.textContent = 'Download'
          dlBtn.onclick = async () => {
            let url = currentUrl
            if (!url.startsWith('data:') && fileId) {
              try { url = await resolveBlobUrl(fileId) } catch {}
            }
            triggerDownload(url, name)
          }
          actions.appendChild(dlBtn)
        }

        const removeBtn = document.createElement('button')
        removeBtn.type = 'button'
        removeBtn.textContent = '✕'
        removeBtn.title = 'Remove attachment'
        removeBtn.onclick = () => {
          const pos = typeof getPos === 'function' ? getPos() : null
          if (pos !== null && pos >= 0) {
            const n = editor.state.doc.nodeAt(pos)
            if (n) {
              // Delete file from IndexedDB if it has a fileId
              if (fileId) {
                deleteFile(fileId).catch(e => {
                  window.dispatchEvent(new CustomEvent('wocus-upload-error', {
                    detail: { message: `Failed to delete file from storage: ${e.message}` }
                  }))
                })
              }
              editor.view.dispatch(editor.state.tr.delete(pos, pos + n.nodeSize))
            }
          }
        }
        actions.appendChild(removeBtn)

        card.appendChild(actions)
        wrap.appendChild(card)
        return wrap
      }

      // Stable root: ProseMirror tracks the returned dom element. Swapping it
      // out via replaceChild (the old update path) left PM painting into the
      // detached old node — card text invisible, card lost on next edit.
      const dom = document.createElement('div')
      const renderInto = () => {
        const built = build()
        dom.className = built.className
        dom.setAttribute('data-file-block', '')
        dom.replaceChildren(...built.childNodes)
      }
      renderInto()

      return {
        dom,
        update: (updatedNode) => {
          if (updatedNode.type.name !== 'fileBlock') return false
          node = updatedNode
          if ((updatedNode.attrs.dataUrl || '') !== currentUrl && updatedNode.attrs.dataUrl) {
            // Revoke old object URL if we're replacing a blob: URL
            if (objectUrl && currentUrl && currentUrl.startsWith('blob:')) {
              URL.revokeObjectURL(objectUrl)
              objectUrl = null
            }
            currentUrl = updatedNode.attrs.dataUrl
            // Track new object URL if it's a blob:
            if (currentUrl.startsWith('blob:')) {
              objectUrl = currentUrl
            }
          }
          renderInto()
          return true
        },
        selectNode: () => { dom.style.outline = '2px solid var(--accent)' },
        deselectNode: () => { dom.style.outline = '' },
        destroy: () => {
          if (objectUrl) URL.revokeObjectURL(objectUrl)
        },
      }
    }
  },
})
