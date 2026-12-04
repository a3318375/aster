import { Bold, Code2, Heading2, Heading3, Italic, List, ListOrdered, Quote, SquareCode } from 'lucide-react'
import { TextSelection } from '@milkdown/kit/prose/state'
import { setBlockType, toggleMark, wrapIn } from '@milkdown/kit/prose/commands'
import { wrapInList } from '@milkdown/kit/prose/schema-list'
import type { EditorView } from '@milkdown/kit/prose/view'
import { Button } from './ui/button'

const inserts = [
  { key: 'h2', label: '二级标题', icon: Heading2, words: 'h2 heading biaoti' },
  { key: 'h3', label: '三级标题', icon: Heading3, words: 'h3 heading biaoti' },
  { key: 'bullet_list', label: '无序列表', icon: List, words: 'list bullet liebiao' },
  { key: 'ordered_list', label: '有序列表', icon: ListOrdered, words: 'list numbered liebiao' },
  { key: 'blockquote', label: '引用', icon: Quote, words: 'quote yinyong' },
  { key: 'code_block', label: '代码块', icon: SquareCode, words: 'code daima' },
]
const formats = [
  { key: 'strong', label: '加粗', icon: Bold },
  { key: 'emphasis', label: '斜体', icon: Italic },
  { key: 'inlineCode', label: '行内代码', icon: Code2 },
]
export type ToolMenu = { kind: 'selection' | 'slash'; left: number; top: number; query: string }
export const choices = (query: string) => inserts.filter(item => (item.label + ' ' + item.words).includes(query.toLowerCase()))

export function locateMenu(view: EditorView, surface: HTMLElement): ToolMenu | null {
  const { selection } = view.state
  if (!view.hasFocus() || view.composing || !(selection instanceof TextSelection)) return null
  const slash = selection.empty && selection.$from.parent.type.name === 'paragraph' &&
    selection.$from.parentOffset === selection.$from.parent.content.size && !selection.$from.marks().some(mark => mark.type.spec.code) &&
    /^\/([^\s/]*)$/.exec(selection.$from.parent.textContent)
  if (selection.empty && !slash) return null
  const host = surface.getBoundingClientRect()
  const start = view.coordsAtPos(selection.from)
  const end = view.coordsAtPos(selection.to)
  return slash
    ? { kind: 'slash', left: Math.max(0, Math.min(start.left - host.left, host.width - 190)), top: end.bottom - host.top + 6, query: slash[1] }
    : { kind: 'selection', left: Math.max(0, Math.min((start.left + end.right) / 2 - host.left - 52, host.width - 110)),
        top: start.top - host.top - 40, query: '' }
}

export function applyTool(view: EditorView, key: string, slash: boolean) {
  if (slash) {
    const { $from } = view.state.selection
    view.dispatch(view.state.tr.delete($from.start(), $from.end()))
  }
  const { state, dispatch } = view
  const { nodes, marks } = state.schema
  if (marks[key]) toggleMark(marks[key])(state, dispatch)
  else if (key === 'h2' || key === 'h3') setBlockType(nodes.heading, { level: key === 'h2' ? 2 : 3 })(state, dispatch)
  else if (key.endsWith('_list')) wrapInList(nodes[key])(state, dispatch)
  else if (key === 'blockquote') wrapIn(nodes.blockquote)(state, dispatch)
  else if (key === 'code_block') setBlockType(nodes.code_block)(state, dispatch)
  view.focus()
}

export function NoteTools({ menu, selected, onSelect }: { menu: ToolMenu; selected: number; onSelect: (key: string) => void }) {
  const slash = menu.kind === 'slash'
  const items = slash ? choices(menu.query) : formats
  return <div style={{ left: menu.left, top: menu.top }} role={slash ? 'listbox' : 'toolbar'} aria-label={slash ? '插入内容' : '文字格式'}
    className={'absolute z-30 rounded-lg border bg-popover p-1 text-popover-foreground shadow-md ' + (slash ? 'grid w-48 gap-px' : 'flex gap-px')}
    onMouseDown={event => event.preventDefault()}>
    {items.map(({ key, label, icon: Icon }, i) => <Button key={key} type="button" variant="ghost" size={slash ? 'sm' : 'icon-xs'}
      role={slash ? 'option' : undefined} aria-selected={slash ? i === selected : undefined} title={label} aria-label={label}
      className={slash ? 'justify-start gap-2 aria-selected:bg-accent' : ''} onClick={() => onSelect(key)}>
      <Icon/>{slash && label}</Button>)}
    {!items.length && <span className="px-2 py-1.5 text-sm text-muted-foreground">没有匹配的命令</span>}
  </div>
}
