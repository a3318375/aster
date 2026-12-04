import { useEffect, useLayoutEffect, useMemo, useRef, useState, type MouseEvent } from 'react'
import { unified } from 'unified'
import remarkParse from 'remark-parse'
import { toString } from 'mdast-util-to-string'
import { Article, InlineSlot, type SourceRange } from './Article'
import Editor from './Editor'
import { Input } from './ui/input'
import { fileName, type Note } from '@/lib/wiki'

type Session = SourceRange & { base: string; offset: number; kind: 'title' | 'block' | 'whole'; command?: string; key: number }
type Props = {
  note: Note; content: string; dark: boolean; autoFocus: boolean
  onChange: (text: string) => void; onSave: () => void
  navigate: (path: string, section?: string) => void; missing: (name: string) => void
}

function leadingTitle(text: string) {
  const first = unified().use(remarkParse).parse(text).children[0]
  if (first?.type !== 'heading' || first.depth !== 1 || !first.position) return null
  return { label: toString(first), from: first.position.start.offset!, to: first.position.end.offset! }
}

function clickedOffset(event: MouseEvent, block: HTMLElement, markdown: string) {
  const doc = document as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
    caretRangeFromPoint?: (x: number, y: number) => Range | null
  }
  const caret = doc.caretPositionFromPoint?.(event.clientX, event.clientY)
  const range = caret ? null : doc.caretRangeFromPoint?.(event.clientX, event.clientY)
  const node = caret?.offsetNode ?? range?.startContainer
  if (!node || node.nodeType !== Node.TEXT_NODE || !block.contains(node)) return markdown.length
  const start = markdown.indexOf(node.textContent || '')
  return start < 0 ? markdown.length : start + (caret?.offset ?? range?.startOffset ?? 0)
}

export function InlineNote({ note, content, dark, autoFocus, onChange, onSave, navigate, missing }: Props) {
  const [session, setSession] = useState<Session | null>(null)
  const surface = useRef<HTMLDivElement>(null)
  const titleInput = useRef<HTMLInputElement>(null)
  const sequence = useRef(0)
  const expected = useRef(content)
  // An external revision supersedes a clean editor, never reuse its old source offsets.
  const active = expected.current === content ? session : null
  useLayoutEffect(() => {
    if (expected.current !== content) { expected.current = content; setSession(null) }
  }, [content])
  const base = active?.base ?? content
  const title = useMemo(() => leadingTitle(base), [base])
  const writable = !note.readOnly
  const name = title?.label || note.title || fileName(note.path)
  const newline = base.includes('\r\n') ? '\r\n' : '\n'

  function start(kind: Session['kind'], from: number, to: number, offset: number, command?: string) {
    expected.current = content
    setSession({ kind, from, to, offset, base: content, command, key: ++sequence.current })
  }

  useEffect(() => {
    if (autoFocus && writable) start('block', content.length, content.length, 0)
  }, []) // This component is keyed by the opened note.
  useLayoutEffect(() => {
    if (active?.kind === 'title') {
      titleInput.current?.focus()
      titleInput.current?.setSelectionRange(active.offset, active.offset)
    }
  }, [active])
  function change(replacement: string) {
    if (!active) return
    const prefix = active.base.slice(0, active.from)
    const gap = active.kind === 'block' && active.from === active.to && prefix.trim() && !/\r?\n\s*$/.test(prefix) ? newline + newline : ''
    const next = prefix + gap + replacement + active.base.slice(active.to)
    expected.current = next
    onChange(next)
  }
  function close() { setSession(null) }
  useEffect(() => {
    if (!active) return
    const outside = (event: Event) => {
      if (event.target instanceof Node && !surface.current?.contains(event.target)) setSession(null)
    }
    document.addEventListener('pointerdown', outside)
    document.addEventListener('focusin', outside)
    return () => {
      document.removeEventListener('pointerdown', outside)
      document.removeEventListener('focusin', outside)
    }
  }, [active])
  function blockRange(block: HTMLElement) {
    const shift = active && Number(block.dataset.from) >= active.to ? content.length - base.length : 0
    return { from: Number(block.dataset.from) + shift, to: Number(block.dataset.to) + shift }
  }
  function openBlock(block: HTMLElement | null, event?: MouseEvent) {
    if (!block) { start('block', content.length, content.length, 0); return }
    const { from, to } = blockRange(block)
    start('block', from, to, event ? clickedOffset(event, block, content.slice(from, to)) : 0)
  }
  function click(event: MouseEvent<HTMLDivElement>) {
    if (!writable || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey || !window.getSelection()?.isCollapsed) return
    const target = event.target as HTMLElement
    if (target.closest('a,button,input,.editor-host') || !target.closest('.prose')) return
    const block = target.closest<HTMLElement>('.note-block') ?? surface.current?.querySelector<HTMLElement>('.note-block:last-child') ?? null
    openBlock(block, event)
  }
  function editTitle(offset: number) {
    const shift = active && title && active.to <= title.from ? content.length - base.length : 0
    start('title', (title?.from ?? 0) + shift, (title?.to ?? 0) + shift, offset)
  }
  const slot = active && active.kind !== 'title' && <Editor key={active.key} dark={dark}
    initial={base.slice(active.from, active.to)} newline={newline} offset={active.offset} selectAll={active.command === 'Mod-a'} initialDelete={active.command}
    onChange={change} onSave={onSave} onFinish={close} onExpand={(offset, key) => {
      if (active.kind === 'whole') return false
      if (key.startsWith('Arrow')) {
        const blocks = Array.from(surface.current?.querySelectorAll<HTMLElement>('.note-block') ?? [])
        const index = blocks.findIndex(block => Number(block.dataset.from) === active.from)
        const backwards = key === 'ArrowLeft' || key === 'ArrowUp'
        const adjacent = blocks[index + (backwards ? -1 : 1)]
        if (index < 0 || !adjacent) return false
        const { from, to } = blockRange(adjacent)
        start('block', from, to, backwards ? to - from : 0)
        return true
      }
      if ((key === 'Backspace' && active.from + offset === 0) || (key === 'Delete' && active.from + offset === content.length)) return false
      start('whole', 0, content.length, active.from + offset, key)
      return true
    }}/>
  return <div ref={surface} onClick={click} onKeyDown={event => {
    if (writable && event.key === 'Enter' && (event.target as HTMLElement).matches('.prose')) {
      event.preventDefault()
      openBlock(surface.current?.querySelector('.note-block') ?? null)
    }
  }}>
    {active?.kind !== 'whole' && <header className="note-header">
      {active?.kind === 'title' ? <Input className="inline-title" ref={titleInput} defaultValue={name} aria-label="笔记标题"
        onChange={event => change('# ' + event.target.value + (title ? '' : newline + newline))}
        onKeyDown={event => { if (!event.nativeEvent.isComposing && (event.key === 'Enter' || event.key === 'Escape')) { event.preventDefault(); close() } }}/> :
        <h1 className={'article-title' + (writable ? ' cursor-text' : '')} tabIndex={writable ? 0 : undefined}
          onClick={event => { if (writable && window.getSelection()?.isCollapsed) editTitle(clickedOffset(event, event.currentTarget, name)) }}
          onKeyDown={event => { if (writable && event.key === 'Enter') { event.preventDefault(); editTitle(name.length) } }}>{name}</h1>}
    </header>}
    <InlineSlot.Provider value={slot}>
      <Article note={note} content={base} navigate={navigate} missing={missing} editable={writable}
        active={active?.kind === 'block' ? active : undefined} whole={active?.kind === 'whole'}/>
    </InlineSlot.Provider>
  </div>
}
