import { Node } from '@tiptap/core'
import { getFile } from './db.js'

export const FileNode = Node.create({
  name: 'fileBlock',
  group: 'block',
  inline: false,
  addAttributes() {
    return {
      fileId: { default: null },
      name: { default: 'untitled' },
      type: { default: 'application/octet-stream' },
      size: { default: 0 },
    }
  },
  parseHTML() {
    return [{ tag: 'div[data-file-block]' }]
  },
  renderHTML({ HTMLAttributes }) {
    return ['div', { ...HTMLAttributes, 'data-file-block': '' }, 0]
  },
  addNodeView() {
    return {
      dom: ({ node }) => {
        const div = document.createElement('div')
        div.setAttribute('data-file-block', '')
        div.style.display = 'flex'
        div.style.alignItems = 'center'
        div.style.gap = '8px'
        div.style.padding = '8px 10px'
        div.style.border = '1px solid var(--border)'
        div.style.borderRadius = '6px'
        div.style.background = 'var(--surface)'
        div.style.margin = '8px 0'
        div.style.minHeight = '44px'

        const icon = document.createElement('span')
        icon.textContent = '📎'
        icon.style.fontSize = '1.2em'
        icon.style.flexShrink = '0'

        const info = document.createElement('div')
        info.style.display = 'flex'
        info.style.flexDirection = 'column'
        info.style.flex = '1'
        info.style.minWidth = '0'

        const name = document.createElement('div')
        name.textContent = node.attrs.name
        name.style.fontWeight = '600'
        name.style.fontSize = '0.9em'
        name.style.overflow = 'hidden'
        name.style.textOverflow = 'ellipsis'
        name.style.whiteSpace = 'nowrap'

        const meta = document.createElement('div')
        const kb = (node.attrs.size / 1024).toFixed(1)
        meta.textContent = `${node.attrs.type} • ${kb} KB`
        meta.style.fontSize = '0.75em'
        meta.style.color = 'var(--muted)'

        info.appendChild(name)
        info.appendChild(meta)

        const download = document.createElement('button')
        download.textContent = 'Download'
        download.style.padding = '4px 10px'
        download.style.fontSize = '0.8em'
        download.style.cursor = 'pointer'
        download.style.flexShrink = '0'
        download.style.border = '1px solid var(--border)'
        download.style.background = 'var(--bg)'
        download.style.color = 'var(--fg)'
        download.style.borderRadius = '4px'

        div.appendChild(icon)
        div.appendChild(info)
        div.appendChild(download)

        download.addEventListener('click', async () => {
          if (!node.attrs.fileId) return
          const file = await getFile(node.attrs.fileId)
          if (file && file.blob) {
            const blob = new Blob([file.blob], { type: file.type })
            const url = URL.createObjectURL(blob)
            const a = document.createElement('a')
            a.href = url
            a.download = file.name
            document.body.appendChild(a)
            a.click()
            document.body.removeChild(a)
            URL.revokeObjectURL(url)
          }
        })

        return div
      },
      update: () => false,
      destroy: () => {},
    }
  }
})
