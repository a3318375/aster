import { useEffect, useId, useMemo, useState, type ComponentProps } from 'react'
import { Archive, BookOpen, ChevronRight, ChevronsDownUp, ChevronsUpDown, FileText, Folder, FolderOpen, FolderPlus, FilePlus2, Trash2, LockKeyhole, Network, Plus, ScrollText } from 'lucide-react'
import { LayoutGroup, MotionConfig, motion } from 'motion/react'
import { Button } from './ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible'
import {
  Sidebar, SidebarContent, SidebarGroup, SidebarGroupAction, SidebarGroupLabel,
  SidebarHeader, SidebarMenu, SidebarMenuButton, SidebarMenuItem, SidebarMenuSub, SidebarSeparator, SidebarTrigger,
} from './ui/sidebar'
import { ContextMenu, ContextMenuTrigger, ContextMenuContent, ContextMenuItem, ContextMenuSeparator } from './ui/context-menu'
import { fileName, isArchivePage, isReadOnlyPath, parentFolder, type Note, type TreeEntry } from '@/lib/wiki'

const ScrollableSidebarContent = motion.create(SidebarContent)
const slide = { duration: .16, ease: [.16, 1, .3, 1] } as const

function TreeButton({ hovered, isActive, ...props }: ComponentProps<typeof SidebarMenuButton> & { hovered: boolean }) {
  // Keep the moving backgrounds outside the button that clips long filenames.
  return <>
    {hovered && <motion.span aria-hidden="true" layoutId="hover" transition={slide} className="tree-indicator bg-sidebar-accent/55"/>}
    {isActive && <motion.span aria-hidden="true" layoutId="selection" transition={slide} className="tree-indicator bg-marker"/>}
    <SidebarMenuButton {...props} isActive={isActive} variant="tree"/>
  </>
}

type Branch = { name: string; path: string; folders: Branch[]; files: Note[] }
function buildTree(notes: Note[], folders: string[]) {
  const root: Branch = { name: '', path: '', folders: [], files: [] }
  const branches = new Map([['', root]])
  function folder(path: string): Branch {
    const existing = branches.get(path)
    if (existing) return existing
    const branch: Branch = { name: path.split('/').pop()!, path, folders: [], files: [] }
    folder(parentFolder(path)).folders.push(branch)
    branches.set(path, branch)
    return branch
  }
  folders.forEach(folder)
  notes.forEach(note => folder(parentFolder(note.path)).files.push(note))
  function sort(branch: Branch) {
    branch.folders.sort((a, b) => a.name.localeCompare(b.name, 'zh'))
    branch.folders.forEach(sort)
  }
  sort(root)
  return root
}
type Props = {
  notes: Note[]; folders: string[]; reveal: string; page: string; onNavigate: (path: string) => void
  onNew: (dir?: string) => void; onNewFolder: (dir: string) => void; onDelete: (entry: TreeEntry) => void
}

export function VaultSidebar({ notes, folders, reveal, page, onNavigate, onNew, onNewFolder, onDelete }: Props) {
  const archive = isArchivePage(page)
  const tree = useMemo(() => buildTree(notes, folders), [notes, folders])
  const layoutGroup = useId()
  const [hovered, setHovered] = useState<string | null>(null)
  const [expanded, setExpanded] = useState(new Set(['wiki']))
  useEffect(() => {
    if (archive) return
    const parents = page.split('/').slice(0, -1)
    if (parents.length) setExpanded(old => new Set([...old, ...parents.map((_, i) => parents.slice(0, i + 1).join('/'))]))
  }, [page, archive])
  useEffect(() => {
    if (!reveal) return
    const parts = reveal.split('/')
    setExpanded(old => new Set([...old, ...parts.map((_, i) => parts.slice(0, i + 1).join('/'))]))
    setHovered(reveal)
  }, [reveal])
  const [target, setTarget] = useState<TreeEntry | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  function targetAt(element: EventTarget | null) {
    const row = element instanceof Element ? element.closest<HTMLElement>('[data-tree-path]') : null
    setTarget(row ? { kind: row.dataset.treeKind as TreeEntry['kind'], path: row.dataset.treePath! } : null)
  }
  const highlighted = menuOpen ? target?.path : hovered
  const directory = target?.kind === 'folder' ? target.path : parentFolder(target?.path ?? '')
  function setFolder(path: string, open: boolean) {
    setExpanded(old => {
      const next = new Set(old)
      if (open) next.add(path)
      else next.delete(path)
      return next
    })
  }
  // The sidebar-11 tree uses Collapsible for branches and SidebarMenuButton for leaves.
  function entries(branch: Branch) {
    return <>
      {branch.folders.map(folder => <SidebarMenuItem key={folder.path}>
        <Collapsible open={expanded.has(folder.path)} onOpenChange={open => setFolder(folder.path, open)}>
          <CollapsibleTrigger asChild><TreeButton data-tree-kind="folder" data-tree-path={folder.path} hovered={highlighted === folder.path}
            onPointerEnter={e => { if (e.pointerType !== 'touch') setHovered(folder.path) }}>
            <ChevronRight data-open={expanded.has(folder.path)} className="transition-transform duration-200 data-[open=true]:rotate-90"/>
            <span aria-hidden="true" className="tree-folder-icon">
              <Folder className={expanded.has(folder.path) ? 'folded-away' : undefined}/>
              <FolderOpen className={expanded.has(folder.path) ? undefined : 'folded-away'}/>
            </span>
            <span title={folder.name}>{folder.name}</span>
          </TreeButton></CollapsibleTrigger>
          <CollapsibleContent className="tree-branch" inert={!expanded.has(folder.path)}>
            <SidebarMenuSub className="mr-0 ml-2.5 translate-none gap-0 py-0 pr-0 pl-[7px]">{entries(folder)}</SidebarMenuSub>
          </CollapsibleContent>
        </Collapsible>
      </SidebarMenuItem>)}
      {branch.files.map(n => {
        const Icon = n.path === 'wiki/index.md' ? BookOpen : n.path === 'wiki/log.md' ? ScrollText : FileText
        return <SidebarMenuItem key={n.path}><TreeButton data-tree-kind="note" data-tree-path={n.path} hovered={highlighted === n.path} isActive={page === n.path}
          onPointerEnter={e => { if (e.pointerType !== 'touch') setHovered(n.path) }}
          aria-current={page === n.path ? 'page' : undefined} title={n.path} onClick={() => onNavigate(n.path)}>
          <Icon/>
          <span>{n.path === 'wiki/index.md' || n.path === 'wiki/log.md' ? n.title : fileName(n.path)}</span>
        </TreeButton></SidebarMenuItem>
      })}
    </>
  }
  function toggleAll() {
    if (expanded.size) setExpanded(new Set())
    else setExpanded(new Set(folders))
  }
  return <Sidebar aria-label="知识库导航" className="top-(--bar-height) h-[calc(100dvh-var(--bar-height))]">
    <SidebarHeader className="flex-row items-center px-4 pt-5 pb-3">
      <Button className="new-note h-10 flex-1 justify-start text-base" onClick={() => onNew()}><Plus/>新建笔记</Button>
      <SidebarTrigger className="size-8 md:hidden" aria-label="收起目录" title="收起目录"/>
    </SidebarHeader>
    <ScrollableSidebarContent layoutScroll className="min-w-0 overflow-x-hidden overflow-y-auto">
      <SidebarGroup className="px-4 py-0"><SidebarMenu>
        <SidebarMenuItem><SidebarMenuButton variant="section" aria-current={archive ? 'page' : undefined} isActive={archive} onClick={() => onNavigate('projects')}><Archive/>项目档案</SidebarMenuButton></SidebarMenuItem>
        <SidebarMenuItem><SidebarMenuButton variant="section" aria-current={page === 'graph' ? 'page' : undefined} isActive={page === 'graph'} onClick={() => onNavigate('graph')}><Network/>知识星图</SidebarMenuButton></SidebarMenuItem>
      </SidebarMenu></SidebarGroup>
      <SidebarSeparator className="mx-4 mt-2 data-[orientation=horizontal]:w-auto"/>
      <ContextMenu onOpenChange={setMenuOpen}><ContextMenuTrigger asChild>
      <SidebarGroup className="flex-1 px-3 pt-0" onContextMenuCapture={event => targetAt(event.target)}
        onPointerDownCapture={event => { if (event.pointerType !== 'mouse' || event.button === 2) targetAt(event.target) }}
        onKeyDown={event => {
          if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
          event.preventDefault()
          const el = event.target as HTMLElement
          const rect = el.getBoundingClientRect()
          el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: rect.left + 12, clientY: rect.bottom }))
        }}>
        <SidebarGroupLabel className="mb-1 gap-2 text-sm font-semibold text-foreground">文件目录 <span className="field-label" lang="en">Files</span></SidebarGroupLabel>
        <SidebarGroupAction className="top-1.5 right-4" title={expanded.size ? '折叠所有目录' : '展开所有目录'} aria-label={expanded.size ? '折叠所有目录' : '展开所有目录'} onClick={toggleAll}>
          {expanded.size ? <ChevronsDownUp/> : <ChevronsUpDown/>}
        </SidebarGroupAction>
        <MotionConfig reducedMotion="user"><LayoutGroup id={layoutGroup}>
          <SidebarMenu aria-label="文件目录" className="isolate gap-0" onPointerLeave={() => setHovered(null)} onPointerCancel={() => setHovered(null)}>
            {entries(tree)}
          </SidebarMenu>
        </LayoutGroup></MotionConfig>
      </SidebarGroup></ContextMenuTrigger>
        <ContextMenuContent className="min-w-40" onPointerUpCapture={event => { if (event.button === 2) event.preventDefault() }}>
          {target && isReadOnlyPath(target.path) ? <ContextMenuItem disabled><LockKeyhole/>原始资料只读</ContextMenuItem> : <>
            <ContextMenuItem onSelect={() => onNew(directory)}><FilePlus2/>新建笔记</ContextMenuItem>
            <ContextMenuItem onSelect={() => onNewFolder(directory)}><FolderPlus/>新建目录</ContextMenuItem>
            {target && target.path !== 'wiki' && <><ContextMenuSeparator/>
              <ContextMenuItem variant="destructive" onSelect={() => onDelete(target)}><Trash2/>{target.kind === 'folder' ? '删除目录' : '删除笔记'}</ContextMenuItem>
            </>}
          </>}
        </ContextMenuContent>
      </ContextMenu>
    </ScrollableSidebarContent>
  </Sidebar>
}
