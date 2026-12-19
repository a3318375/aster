import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { GripVertical } from 'lucide-react'
import { Editor, editorViewCtx, editorViewOptionsCtx, defaultValueCtx, rootCtx, serializerCtx, remarkStringifyOptionsCtx } from '@milkdown/kit/core'
import { commonmark } from '@milkdown/kit/preset/commonmark'
import { gfm } from '@milkdown/kit/preset/gfm'
import { history } from '@milkdown/kit/plugin/history'
import { clipboard } from '@milkdown/kit/plugin/clipboard'
import { block, blockSpec, BlockProvider } from '@milkdown/kit/plugin/block'
import { Plugin, TextSelection } from '@milkdown/kit/prose/state'
import { Decoration, DecorationSet, type EditorView } from '@milkdown/kit/prose/view'
import { $prose } from '@milkdown/kit/utils'
import { wikiPlugins } from '@/lib/milkdown-wiki'
import { markdownWriter } from '@/lib/markdown-source'
import { noteHref, type Note } from '@/lib/wiki'
import { NoteMetadata } from './Article'
import { InlineNote } from './InlineNote'
import { Button } from './ui/button'
import { NoteTools, choices, locateMenu, applyTool, type ToolMenu } from './NoteTools'

type Props = React.ComponentProps<typeof InlineNote> & { onReady: () => void; notes: Note[] }

function resolveLink(target: string, note: Note, notes: Note[]) {
  const known = note.links.find(link => link.target === target)
  if (known) return known.path
  const name = target.split('#')[0].replace(/\.md$/i, '')
  if (!name) return note.path
  const relative = note.path.slice(0, note.path.lastIndexOf('/') + 1) + name
  for (const path of [name, relative]) {
    if (notes.some(item => item.path === path + '.md')) return path + '.md'
  }
  const matches = notes.filter(item => item.title === name || item.path.split('/').pop() === name + '.md')
  return matches.length === 1 ? matches[0].path : undefined
}

export default function RichNote(props: Props) {
  const latestText = useRef(props.content)
  const [revision, setRevision] = useState(0)
  if (latestText.current !== props.content) {
    latestText.current = props.content
    setRevision(revision + 1)
  }
  return <WritingSurface key={revision} {...props} onChange={text => {
    latestText.current = text
    props.onChange(text)
  }}/>
}

function WritingSurface(props: Props) {
  const surface = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLDivElement>(null)
  const current = useRef(props)
  current.current = props
  const view = useRef<EditorView | null>(null)
  const [fallback, setFallback] = useState(false)
  const [mounted, setMounted] = useState(false)
  const [hasTitle, setHasTitle] = useState(true)
  const [metadata] = useState(() => document.createElement('div'))
  const [grip] = useState(() => document.createElement('div'))
  const [menu, setMenu] = useState<ToolMenu | null>(null)
  const [selected, setSelected] = useState(0)
  const menuRef = useRef(menu)
  const indexRef = useRef(0)

  useEffect(() => {
    if (!root.current) return
    let live = true
    let dismissed = false
    let writer: ReturnType<typeof markdownWriter> = null
    const initial = current.current.content
    const host = surface.current!
    grip.className = 'block-grip'
    metadata.contentEditable = 'false'
    function updateTitle(v: EditorView) {
      const first = v.state.doc.firstChild
      setHasTitle(first?.type.name === 'heading' && first.attrs.level === 1)
    }
    function refreshMenu(v: EditorView) {
      if (!live) return
      const next = dismissed ? null : locateMenu(v, host)
      if (next?.query !== menuRef.current?.query || next?.kind !== menuRef.current?.kind) {
        setSelected(0)
        indexRef.current = 0
      }
      menuRef.current = next
      setMenu(next)
    }
    const sync = $prose(() => new Plugin({
      props: {
        decorations(state) {
          const decorations: Decoration[] = []
          const first = state.doc.firstChild
          const afterTitle = first?.type.name === 'heading' && first.attrs.level === 1 ? first.nodeSize : 0
          decorations.push(Decoration.widget(afterTitle, metadata, { key: 'note-metadata', side: -1, ignoreSelection: true }))
          let index = 0
          state.doc.descendants((node, pos) => {
            if (node.type.name === 'heading' && [2, 3].includes(node.attrs.level)) {
              decorations.push(Decoration.node(pos, pos + node.nodeSize, { id: 'h-' + index++ }))
            }
            if (node.type.name === 'yoyowikiWikiLink') {
              const target = String(node.attrs.target).trim()
              const path = resolveLink(target, current.current.note, current.current.notes)
              const section = target.split('#')[1]
              decorations.push(Decoration.node(pos, pos + node.nodeSize, {
                href: path ? noteHref(path) + (section ? '&section=' + encodeURIComponent(section) : '') : '#missing=' + encodeURIComponent(target),
                class: path ? 'wikilink' : 'missing-link',
              }))
            }
          })
          return DecorationSet.create(state.doc, decorations)
        },
        handleClick(_v, _pos, event) {
          const link = (event.target as HTMLElement).closest<HTMLAnchorElement>('a')
          if (!link) return false
          const target = link.dataset.wiki?.trim()
          if (target) {
            const { note, notes, navigate, missing } = current.current
            const path = resolveLink(target, note, notes)
            if (path && (event.ctrlKey || event.metaKey || event.shiftKey)) window.open(link.href, '_blank', 'noopener')
            else if (path) navigate(path, target.split('#')[1])
            else missing(target)
          } else if (/^(https?:|mailto:)/i.test(link.href)) window.open(link.href, '_blank', 'noopener,noreferrer')
          event.preventDefault()
          return true
        },
        handleKeyDown(v, event) {
          if (event.isComposing || v.composing || event.keyCode === 229) return false
          const active = menuRef.current
          if (!active) return false
          if (event.key === 'Escape') {
            dismissed = true
            refreshMenu(v)
            return true
          }
          if (active.kind !== 'slash') return false
          const options = choices(active.query)
          if (!options.length) return false
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            indexRef.current = (indexRef.current + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length
            setSelected(indexRef.current)
            return true
          }
          if (event.key === 'Enter') {
            applyTool(v, options[indexRef.current].key, true)
            return true
          }
          return false
        },
        handleDOMEvents: {
          focus(v) { requestAnimationFrame(() => { if (live) refreshMenu(v) }); return false },
          blur() { menuRef.current = null; setMenu(null); return false },
        },
      },
      view: () => ({
        update(v, prev) {
          if (!live) return
          if (v.state.doc !== prev.doc || !v.state.selection.eq(prev.selection)) dismissed = false
          if (v.state.doc !== prev.doc) {
            updateTitle(v)
            if (writer) current.current.onChange(writer(v.state.doc))
          }
          refreshMenu(v)
        },
      }),
    }))
    const editor = Editor.make().config(ctx => {
      ctx.set(rootCtx, root.current!)
      ctx.set(defaultValueCtx, initial)
      ctx.update(remarkStringifyOptionsCtx, opts => ({ ...opts, bullet: '-' as const }))
      ctx.set(editorViewOptionsCtx, { attributes: { class: 'prose wiki-editor', 'aria-label': '笔记正文', 'aria-multiline': 'true', spellcheck: 'false' } })
      ctx.set(blockSpec.key, { view: () => {
        const provider = new BlockProvider({ ctx, content: grip, root: host, getPlacement: () => 'left-start', getOffset: () => 3 })
        provider.update()
        return { update: provider.update, destroy: provider.destroy }
      } })
    }).use(commonmark).use(gfm).use(history).use(clipboard).use(wikiPlugins).use(sync).use(block)
    const created = editor.create()
    created.then(() => {
      if (!live) return
      editor.action(ctx => {
        const v = ctx.get(editorViewCtx)
        const save = markdownWriter(initial, v.state.doc, ctx.get(serializerCtx))
        if (!save) { setFallback(true); return }
        view.current = v
        if (current.current.autoFocus) {
          let tr = v.state.tr
          if (tr.doc.lastChild?.type.name !== 'paragraph') tr = tr.insert(tr.doc.content.size, v.state.schema.nodes.paragraph.create())
          v.dispatch(tr.setSelection(TextSelection.atEnd(tr.doc)))
          v.focus()
        }
        writer = save
        updateTitle(v)
        setMounted(true)
        current.current.onReady()
      })
    }).catch(error => { if (live) { console.error(error); setFallback(true) } })
    const reposition = () => { if (view.current) refreshMenu(view.current) }
    window.addEventListener('resize', reposition)
    return () => {
      live = false
      view.current = null
      window.removeEventListener('resize', reposition)
      void created.then(() => editor.destroy()).catch(() => {})
    }
  }, [fallback, grip, metadata])

  useEffect(() => {
    if (fallback) current.current.onReady()
    const v = view.current
    if (v) v.updateState(v.state)
  }, [props.note, props.notes, fallback])

  if (fallback) return <InlineNote {...props}/>
  return <article className="writing-surface relative" ref={surface}>
    {!hasTitle && <h1 className="article-title">{props.note.title}</h1>}
    <div ref={root}/>
    {mounted && createPortal(<NoteMetadata note={props.note}/>, metadata)}
    {mounted && createPortal(<Button variant="ghost" size="icon-xs" aria-label="拖动段落" title="拖动段落" tabIndex={-1}
      className="cursor-grab text-muted-foreground active:cursor-grabbing"><GripVertical/></Button>, grip)}
    {menu && <NoteTools menu={menu} selected={selected} onSelect={key => { if (view.current) applyTool(view.current, key, menu.kind === 'slash') }}/>}
  </article>
}
