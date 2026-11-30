<script>
  import { onMount } from 'svelte'
  import { Editor } from '@tiptap/core'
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

  let { onUpdate, onReady, noteId = null, createFileFn = null } = $props()

  let el
  let editor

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
        handlePaste(_view, event) {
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
          keydown: (_view, event) => {
            if (event.repeat) return false
            if (event.ctrlKey || event.metaKey || event.altKey) return false
            const key = event.key
            if (key === 'Enter') playKeySound('enter')
            else if (key === 'Backspace') playKeySound('backspace')
            else if (key === ' ' || key === 'Spacebar') playKeySound('space')
            else if (key.length === 1) playKeySound('letter')
            return false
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
    background: var(--code-bg); border-radius: 4px;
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

  /* Tables (Notion-like) */
  .editor :global(.ProseMirror table) {
    border-collapse: collapse;
    table-layout: fixed;
    width: 100%;
    margin: 0.8em 0;
    overflow: hidden;
  }
  .editor :global(.ProseMirror th),
  .editor :global(.ProseMirror td) {
    border: 1px solid var(--border);
    padding: 6px 10px;
    vertical-align: top;
    position: relative;
    min-width: 60px;
  }
  .editor :global(.ProseMirror th) {
    background: color-mix(in srgb, var(--accent) 8%, var(--surface));
    font-weight: 700;
    text-align: left;
  }
  .editor :global(.ProseMirror tr.selectedCell),
  .editor :global(.ProseMirror .selectedCell:after) { background: color-mix(in srgb, var(--accent) 12%, transparent); }
  .editor :global(.ProseMirror .selectedCell:after) {
    content: ''; position: absolute; inset: 0; pointer-events: none;
  }
  .editor :global(.ProseMirror table p) { margin: 0; }
  .editor :global(.ProseMirror .tableWrapper) { overflow-x: auto; margin: 0.8em 0; }
  .editor :global(.ProseMirror .column-resize-handle) {
    position: absolute; right: -2px; top: 0; bottom: 0; width: 4px;
    background: var(--accent); pointer-events: none;
  }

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
    border-radius: 4px; color: var(--fg); text-align: left;
  }
  :global(.slash-item:hover), :global(.slash-item.slash-selected) { background: var(--hover); }
  :global(.slash-icon) {
    width: 22px; text-align: center; font-size: 12px; opacity: 0.6;
  }
</style>
