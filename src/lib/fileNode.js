import { Node } from '@tiptap/core'

export const FileNode = Node.create({
  name: 'fileBlock',
  group: 'block',
  inline: false,
  addAttributes() {
    return {
      dataUrl: { default: '' },
      name: { default: 'untitled' },
      type: { default: 'application/octet-stream' },
      size: { default: 0 },
    }
  },
  parseHTML() {
    return [
      {
        tag: 'img[data-file-block]',
        getAttrs: (el) => ({
          dataUrl: el.getAttribute('src'),
          name: el.getAttribute('alt') || 'untitled',
          type: 'image',
          size: 0,
        }),
      },
      {
        tag: 'a[data-file-block]',
        getAttrs: (el) => ({
          dataUrl: el.getAttribute('href'),
          name: el.getAttribute('download') || el.textContent || 'untitled',
          type: 'application/octet-stream',
          size: 0,
        }),
      },
      {
        tag: 'div[data-file-block]',
        getAttrs: (el) => {
          const link = el.querySelector('a[data-file-block]')
          return link
            ? {
                dataUrl: link.getAttribute('href'),
                name: link.getAttribute('download') || link.textContent || 'untitled',
                type: 'application/octet-stream',
                size: 0,
              }
            : { dataUrl: '', name: 'untitled', type: 'application/octet-stream', size: 0 }
        },
      },
    ]
  },
  renderHTML({ HTMLAttributes }) {
    const { dataUrl, name, type } = HTMLAttributes
    const rest = { ...HTMLAttributes }
    delete rest.dataUrl
    delete rest.name
    delete rest.type
    delete rest.size

    const isImage = type.startsWith('image/')
    if (isImage) {
      return [
        'img',
        {
          ...rest,
          'data-file-block': '',
          src: dataUrl,
          alt: name,
          style: 'max-width:100%;height:auto;display:block;margin:1em 0;',
        },
      ]
    }
    return [
      'div',
      { ...rest, 'data-file-block': '' },
      [
        'a',
        {
          'data-file-block': '',
          href: dataUrl,
          download: name,
          style: 'color:var(--accent);text-decoration:underline;',
        },
        `📎 ${name}`,
      ],
    ]
  },
  addNodeView() {
    return {
      dom: ({ node }) => {
        const { dataUrl, name, type } = node.attrs
        const isImage = type.startsWith('image/')

        const div = document.createElement('div')
        div.setAttribute('data-file-block', '')
        div.style.display = 'flex'
        div.style.flexDirection = 'column'
        div.style.gap = '6px'
        div.style.padding = '10px 12px'
        div.style.border = '1px solid var(--border)'
        div.style.borderRadius = '6px'
        div.style.background = 'var(--surface)'
        div.style.margin = '8px 0'

        if (isImage) {
          const img = document.createElement('img')
          img.src = dataUrl
          img.alt = name
          img.style.maxWidth = '100%'
          img.style.height = 'auto'
          img.style.display = 'block'
          img.style.borderRadius = '4px'
          div.appendChild(img)
        }

        const link = document.createElement('a')
        link.href = dataUrl
        link.download = name
        link.textContent = isImage ? `Open ${name}` : `📎 ${name}`
        link.style.fontSize = '0.9em'
        link.style.fontWeight = '600'
        link.style.color = 'var(--accent)'
        link.style.textDecoration = 'underline'
        link.style.display = 'inline-block'

        div.appendChild(link)
        return div
      },
      update: () => false,
      destroy: () => {},
    }
  }
})
