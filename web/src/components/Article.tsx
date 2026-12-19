import { createContext, useContext, useMemo, type ReactNode } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'
import { visit } from 'unist-util-visit'
import { toString } from 'mdast-util-to-string'
import type { Root, RootContent, PhrasingContent, Text } from 'mdast'
import type { Element, ElementContent, Root as HTMLRoot } from 'hast'
import { Archive, CalendarDays, FilePenLine, FolderClosed, Link2, Lightbulb, LockKeyhole, Waypoints } from 'lucide-react'
import { category, noteHref, type Heading, type Note } from '@/lib/wiki'

import { Alert, AlertTitle, AlertDescription } from './ui/alert'
import { Button } from './ui/button'
import { Card, CardContent } from './ui/card'
import { Checkbox } from './ui/checkbox'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from './ui/table'

export function headingsFor(content: string): Heading[] {
  const headings: Heading[] = []
  visit(unified().use(remarkParse).parse(content), 'heading', n => {
    if (n.depth === 2 || n.depth === 3) headings.push({ text: toString(n), depth: n.depth, id: 'h-' + headings.length })
  })
  return headings
}
function wikiSyntax(info: Note) {
  return (tree: Root) => {
    if (tree.children[0]?.type === 'heading' && tree.children[0].depth === 1) tree.children.shift()
    let headingIndex = 0
    visit(tree, 'heading', n => { if (n.depth === 2 || n.depth === 3) n.data = { ...n.data, hProperties: { id: 'h-' + headingIndex++ } } })
    visit(tree, 'blockquote', n => {
      const p = n.children[0]
      if (p?.type !== 'paragraph' || p.children[0]?.type !== 'text') return
      const text = p.children[0]
      const match = /^\[!(note|flow)\][ \t]*([^\n]*)\n?/i.exec(text.value)
      if (!match) return
      n.data = { hProperties: { className: [match[1].toLowerCase() + '-callout'], title: match[2].trim() } }
      text.value = text.value.slice(match[0].length)
      if (p.children.length === 1 && !text.value) n.children.shift()
    })
    const rewrite = (node: Root | RootContent) => {
      if (!('children' in node) || node.type === 'link' || node.type === 'linkReference') return
      const children: RootContent[] = []
      for (const child of node.children) {
        if (child.type !== 'text') { rewrite(child); children.push(child); continue }
        let start = 0
        const plain = (value: string): Text => ({ type: 'text', value })
        for (const m of child.value.matchAll(/\[\[([^\[\]\n|]+)(?:\|([^\[\]\n]+))?\]\]/g)) {
          const target = m[1].trim()
          const link = info.links.find(l => l.target === target)
          if (!link) continue
          children.push(plain(child.value.slice(start, m.index)))
          const url = link.path ? noteHref(link.path) + '&section=' + encodeURIComponent(target.split('#')[1] || '') : '#missing=' + encodeURIComponent(target)
          children.push({ type: 'link', url, children: [plain(m[2] || target)] })
          start = m.index + m[0].length
        }
        children.push(plain(child.value.slice(start)))
      }
      node.children = children as PhrasingContent[]
    }
    rewrite(tree)
  }
}
function innerText(n: ElementContent): string {
  if (n.type === 'text') return n.value
  return n.type === 'element' ? n.children.map(innerText).join('') : ''
}
function Flow({ node }: { node: Element }) {
  const list = node.children.find((n): n is Element => n.type === 'element' && n.tagName === 'ol')
  const steps = list?.children.filter((n): n is Element => n.type === 'element' && n.tagName === 'li') || []
  const icons = [Archive, FilePenLine, Waypoints]
  return <ol className="flow">{steps.map((step, i) => {
    const title = step.children.find(n => n.type === 'element' && n.tagName === 'strong')
    const Icon = icons[i % icons.length]
    return <li key={i}><Card className="h-full gap-0 py-4 shadow-none"><CardContent className="grid gap-1 px-4">
      <Icon className="mb-2 size-5 text-muted-foreground"/>
      <strong className="text-base">{title && innerText(title)}</strong>
      <span className="text-sm text-muted-foreground">{step.children.filter(n => n !== title).map(innerText).join('').trim()}</span>
    </CardContent></Card></li>
  })}</ol>
}

export const InlineSlot = createContext<ReactNode>(null)
function ActiveBlock() { return useContext(InlineSlot) }

export type SourceRange = { from: number; to: number }
function markEditableBlocks(active?: SourceRange) {
  return () => (tree: HTMLRoot) => {
    const blocks = tree.children.map((node): HTMLRoot['children'][number] => {
      if (node.type !== 'element' || !node.position) return node
      const { start, end } = node.position
      const selected = active && start.offset === active.from && end.offset === active.to
      return {
        type: 'element', tagName: 'div',
        properties: { className: ['note-block'], 'data-from': start.offset, 'data-to': end.offset, 'data-kind': node.tagName },
        children: selected ? [{ type: 'element', tagName: 'section', properties: {}, children: [] }] : [node],
      }
    })
    tree.children = blocks
  }
}

export function NoteMetadata({ note }: { note: Note }) {
  const date = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(note.updated))
  const links = new Set(note.links.map(link => link.path).filter(path => path && path !== note.path)).size
  return <div className="metadata">
      <span><FolderClosed/>{category(note)}</span>
      <time dateTime={note.updated} title="最后修改日期"><CalendarDays/>{date.replaceAll('/', '.')}</time>
      {links > 0 && <span><Link2/>{links} 条出链</span>}
      {note.readOnly && <span><LockKeyhole/>只读</span>}
    </div>
}

type Props = { note: Note; content: string; navigate: (path: string, section?: string) => void; missing: (name: string) => void; active?: SourceRange; editable?: boolean; whole?: boolean }
export function Article({ note, content, navigate, missing, active, editable, whole }: Props) {
  const plugin = useMemo(() => () => wikiSyntax(note), [note])
  const blocks = useMemo(() => editable ? [markEditableBlocks(active)] : [], [editable, active])
  return <article className="article" aria-label={note.title}>
    <NoteMetadata note={note}/>
    <div className={editable ? "prose writable" : "prose"} tabIndex={editable ? 0 : undefined} aria-label={editable ? "笔记正文" : undefined}>{whole ? <ActiveBlock/> : <ReactMarkdown rehypePlugins={blocks} remarkPlugins={[remarkGfm, plugin]} components={{
      section: ActiveBlock,
      blockquote: ({ node, className, children, title }) => className === 'flow-callout' && node ? <Flow node={node}/> :
        className === 'note-callout' ? <Alert role="note" className="my-5"><Lightbulb/><AlertTitle className="text-base">{title || '笔记'}</AlertTitle>
          <AlertDescription className="text-base">{children}</AlertDescription></Alert> : <blockquote>{children}</blockquote>,
      table: ({ children }) => <Table>{children}</Table>,
      thead: ({ children }) => <TableHeader>{children}</TableHeader>,
      tbody: ({ children }) => <TableBody>{children}</TableBody>,
      tr: ({ children }) => <TableRow>{children}</TableRow>,
      th: ({ children, style }) => <TableHead style={style}>{children}</TableHead>,
      td: ({ children, style }) => <TableCell style={style}>{children}</TableCell>,
      input: ({ checked }) => <Checkbox aria-label="任务" disabled checked={checked}/>,
      a: ({ href, children }) => {
        if (href?.startsWith('#note=')) {
          const params = new URLSearchParams(href.slice(1))
          return <a className="wikilink" href={href} onClick={e => {
            if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
            e.preventDefault(); navigate(params.get('note')!, params.get('section') || undefined)
          }}>{children}</a>
        }
        if (href?.startsWith('#missing=')) {
          const target = decodeURIComponent(href.slice(9))
          return <Button variant="link" className="missing-link h-auto p-0 text-[inherit]" onClick={() => missing(target)} title="创建链接目标">{children}</Button>
        }
        return <a href={href} rel="noreferrer" target="_blank">{children}</a>
      },
    }}>{content}</ReactMarkdown>}{active && active.from === active.to && !whole && <ActiveBlock/>}</div>
  </article>
}
