import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { CheckCheck, CircleAlert, FolderClosed, GitFork, Library, Moon, PanelRightClose, PanelRightOpen, PencilLine, Search, Sun } from 'lucide-react'
import StarMap from './components/StarMap'
import { InlineNote } from './components/InlineNote'
import { useNoteDocument } from './hooks/use-note-document'
import { headingsFor } from './components/Article'
import { DeleteEntryDialog } from './components/DeleteEntryDialog'
import { VaultSidebar } from './components/Sidebar'
import { Alert, AlertDescription } from './components/ui/alert'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from './components/ui/alert-dialog'
import { SidebarInset, SidebarProvider, SidebarTrigger, useSidebar } from './components/ui/sidebar'
import { Sheet, SheetClose, SheetContent, SheetTitle, SheetTrigger } from './components/ui/sheet'
import { Separator } from './components/ui/separator'
import { Inspector } from './components/Inspector'
import { Button } from './components/ui/button'
import { Kbd } from './components/ui/kbd'
import { api, containsPath, parentFolder, type TreeEntry, type VaultTree, errorText, fileName, locationPage, isArchivePage, pageHref, noteHref, startNote, writeNote, type Heading, type Note } from './lib/wiki'

const wideViewport = matchMedia('(min-width: 1280px)')
function subscribeWide(callback: () => void) {
  wideViewport.addEventListener('change', callback)
  return () => wideViewport.removeEventListener('change', callback)
}
const RichNote = lazy(() => import('./components/RichNote'))
const ProjectArchive = lazy(() => import('./components/ProjectArchive'))
const NoteDialog = lazy(() => import('./components/NoteDialog'))

export function App() {
  return <SidebarProvider className="h-dvh min-h-0 flex-col overflow-hidden"><Workspace/></SidebarProvider>
}

function Workspace() {
  const [notes, setNotes] = useState<Note[]>([])
  const [folders, setFolders] = useState<string[]>([])
  const [reveal, setReveal] = useState('')
  const [deleting, setDeleting] = useState<TreeEntry | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [listError, setListError] = useState('')
  const [current, setPage] = useState(locationPage)
  const archive = isArchivePage(current)
  const { open, isMobile, setOpenMobile } = useSidebar()
  const wide = useSyncExternalStore(subscribeWide, () => wideViewport.matches)
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'))
  function toggleTheme() {
    const next = !dark
    document.documentElement.classList.toggle('dark', next)
    document.querySelector('meta[name="theme-color"]')?.setAttribute('content', next ? '#141414' : '#ffffff')
    try { localStorage.setItem('yoyowiki-theme', next ? 'dark' : 'light') } catch {}
    setDark(next)
  }
  const [docked, setDocked] = useState(() => {
    try { return localStorage.getItem('yoyowiki-inspector') !== 'closed' } catch { return true }
  })
  function toggleDock() {
    try { localStorage.setItem('yoyowiki-inspector', docked ? 'closed' : 'open') } catch {}
    setDocked(!docked)
  }
  const [contextOpen, setContextOpen] = useState(false)
  useEffect(() => { if (wide) setContextOpen(false) }, [wide])
  const [dialog, setDialog] = useState<{ kind: 'search' | 'new' | 'folder'; name: string; dir?: string } | null>(null)
  const [newPath, setNewPath] = useState('')
  const [activeHeading, setActiveHeading] = useState('')
  const requestID = useRef(0)
  const navigationID = useRef(0)
  const pendingSection = useRef(new URLSearchParams(location.hash.slice(1)).get('section'))
  const reader = useRef<HTMLDivElement>(null)
  const graphFocus = useRef(startNote)
  useEffect(() => {
    if (!current && notes.length) {
      setPage(notes.find(n => n.path === startNote)?.path ?? notes[0].path)
    }
  }, [current, notes])
  const liveNote = notes.find(n => n.path === current)
  const refresh = useCallback(async () => {
    const id = ++requestID.current
    try {
      const tree = await api<VaultTree>('/api/tree')
      if (id !== requestID.current) return
      setNotes(old => JSON.stringify(old) === JSON.stringify(tree.notes) ? old : tree.notes)
      setFolders(old => JSON.stringify(old) === JSON.stringify(tree.folders) ? old : tree.folders)
      setLoaded(true); setListError('')
    } catch (e) { if (id === requestID.current) setListError(errorText(e)) }
  }, [])
  useEffect(() => {
    void refresh()
    const onFocus = () => { if (!document.hidden) void refresh() }
    const timer = window.setInterval(onFocus, 12000)
    window.addEventListener('focus', onFocus)
    return () => { window.clearInterval(timer); window.removeEventListener('focus', onFocus) }
  }, [refresh])
  const { doc, dirty, saving, error: docError, change, flush, reload } = useNoteDocument(current, liveNote, refresh)
  const note = liveNote || ((dirty || saving) ? doc?.note : undefined)
  const [confirmDiscard, setConfirmDiscard] = useState(false)
  function switchPage(path: string, section?: string) {
    if (note && current !== 'graph') graphFocus.current = current
    pendingSection.current = section || null
    setPage(path); setNewPath(''); setActiveHeading('')
    setDialog(null)
    setOpenMobile(false)
    setContextOpen(false)
    reader.current?.scrollTo(0, 0)
  }
  async function navigate(path: string, section?: string) {
    const id = ++navigationID.current
    if (path === current) {
      setDialog(null)
      setOpenMobile(false)
      setContextOpen(false)
      if (section) jumpSection(section)
      return
    }
    if (!await flush() || id !== navigationID.current) return
    history.pushState(null, '', pageHref(path) + (section ? '&section=' + encodeURIComponent(section) : ''))
    switchPage(path, section)
  }
  const onBack = useRef(() => {})
  onBack.current = async () => {
    const id = ++navigationID.current
    const target = locationPage()
    const section = new URLSearchParams(location.hash.slice(1)).get('section') || undefined
    const saved = await flush()
    if (id !== navigationID.current) return
    if (saved) switchPage(target, section)
    else history.pushState(null, '', pageHref(current))
  }
  useEffect(() => {
    const hash = () => onBack.current()
    const keys = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's' && !event.defaultPrevented) { event.preventDefault(); void flush() }
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') { event.preventDefault(); setOpenMobile(false); setContextOpen(false); setDialog({ kind: 'search', name: '' }) }
    }
    window.addEventListener('hashchange', hash)
    window.addEventListener('keydown', keys)
    return () => { window.removeEventListener('hashchange', hash); window.removeEventListener('keydown', keys) }
  }, [flush])
  const headings = useMemo(() => headingsFor(doc?.text || ''), [doc?.text])
  function jump(h: Heading) {
    document.getElementById(h.id)?.scrollIntoView({ block: 'start', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
    setActiveHeading(h.id)
    setContextOpen(false)
  }
  function jumpSection(section: string) {
    const h = headings.find(h => h.text === section)
    if (h) jump(h)
  }
  useEffect(() => {
    if (!doc) return
    const target = headings.find(h => h.text === pendingSection.current)
    if (target && document.getElementById(target.id)) { document.getElementById(target.id)!.scrollIntoView(); pendingSection.current = null }
    setActiveHeading(old => target?.id || (headings.some(h => h.id === old) ? old : headings[0]?.id || ''))
  }, [doc?.note.path, headings])
  async function create(path: string, title: string) {
    if (!await flush()) throw new Error('请先处理当前笔记的保存错误。')
    await writeNote(path, '# ' + title + '\n\n')
    await refresh()
    history.pushState(null, '', noteHref(path))
    switchPage(path)
    setNewPath(path)
  }
  async function createFolder(path: string) {
    await api('/api/folders?' + new URLSearchParams({ path }), { method: 'POST' })
    setFolders(old => old.includes(path) ? old : [...old, path])
    setReveal(path)
    setDialog(null)
    if (isMobile) setOpenMobile(true)
    await refresh()
  }
  function openTreeForm(kind: 'new' | 'folder', dir?: string) {
    setOpenMobile(false)
    setDialog({ kind, name: '', dir })
  }
  function deleted(entry: TreeEntry) {
    setDeleting(null)
    setNotes(old => old.filter(n => !containsPath(entry, n.path)))
    setFolders(old => old.filter(path => !containsPath(entry, path)))
    if (containsPath(entry, reveal)) setReveal('')
    if (!archive && containsPath(entry, current)) {
      history.replaceState(null, '', location.pathname + location.search)
      switchPage('')
    }
    void refresh()
  }
  const newNote = (name = '') => {
    const clean = name.split('#')[0].replace(/\.md$/i, '')
    const parts = clean.split('/')
    setOpenMobile(false)
    setDialog({ kind: 'new', name: parts.pop() || '', dir: parts.length ? parts.join('/') : undefined })
  }
  const edges = useMemo(() => notes.reduce((sum, n) => sum + new Set(n.links.map(l => l.path).filter(p => p && p !== n.path)).size, 0), [notes])
  const graph = current === 'graph'
  const missingDraft = dirty && !liveNote
  const activeDocError = missingDraft ? '原笔记已移动或删除。草稿保留在这里，可以下载 Markdown 副本。' : docError || listError
  const title = archive ? '项目档案' : graph ? '知识星图' : (note?.title || fileName(current))
  useEffect(() => { document.title = (title ? title + ' · ' : '') + 'YoyoWiki' }, [title])
  const inspector = !archive && note && doc && <Inspector notes={notes} note={note} headings={headings}
    active={activeHeading} navigate={navigate} jump={jump}/>

  const contextExpanded = wide ? docked : contextOpen
  const contextLabel = contextExpanded ? '收起笔记侧栏' : '展开笔记侧栏'
  const contextButton = <Button variant="ghost" size="icon-sm" aria-label={contextLabel} title={contextLabel}
    {...(wide ? { onClick: toggleDock, 'aria-expanded': docked, 'aria-controls': 'context-panel' } : {})}>
    {contextExpanded ? <PanelRightClose/> : <PanelRightOpen/>}
  </Button>

  return <>
    <header aria-label="工作区工具栏" className="workspace-bar flex shrink-0 items-center gap-1 border-b bg-background pr-1 sm:gap-3 sm:pr-4">
      <div className="flex h-full shrink-0 items-center gap-2 pl-3 md:w-(--sidebar-width) md:gap-2.5 md:border-r md:px-5">
        <span className="yoyowiki-mark" aria-hidden="true"><i/><i/><i/><i/></span>
        <span className="wordmark">YoyoWiki</span>
        <SidebarTrigger aria-label={open && !isMobile ? '收起目录' : '打开目录'} title={open && !isMobile ? '收起目录' : '打开目录'} className="ml-auto size-9 text-muted-foreground"/>
      </div>
      <div className="hidden min-w-0 items-center gap-2 pl-2 text-sm text-muted-foreground md:flex">
        <Library className="size-4 shrink-0"/><span className="shrink-0">个人知识库</span>
        {title && <><span aria-hidden="true" className="mx-1 text-chart-3">/</span><span className="truncate text-foreground">{title}</span></>}
      </div>
      <Button variant="ghost" size="sm" aria-label="全局搜索" className="ml-auto gap-2 text-muted-foreground sm:w-52 sm:justify-start sm:border sm:bg-muted/60" onClick={() => {
        setOpenMobile(false); setContextOpen(false); setDialog({ kind: 'search', name: '' })
      }}><Search/><span className="hidden sm:inline">全局搜索</span>
        <Kbd className="ml-auto hidden border bg-background sm:inline-flex">{/Mac/i.test(navigator.platform) ? '⌘' : 'Ctrl'} K</Kbd></Button>
      <Button variant="ghost" size="icon-sm" onClick={toggleTheme} aria-label={dark ? '切换到日间主题' : '切换到夜间主题'}
        title={dark ? '切换到日间主题' : '切换到夜间主题'}>{dark ? <Sun/> : <Moon/>}</Button>
      {inspector && (wide ? contextButton : <Sheet modal={isMobile} open={contextOpen} onOpenChange={setContextOpen}>
        <SheetTrigger asChild>{contextButton}</SheetTrigger>
        <SheetContent side="right" showCloseButton={false} aria-describedby={undefined}
          className="w-80 max-w-[calc(100vw-3rem)] gap-0 bg-sidebar data-[state=open]:duration-200 data-[state=closed]:duration-150 md:top-(--bar-height) md:h-[calc(100dvh-var(--bar-height))]">
          <div className="flex h-12 shrink-0 items-center justify-between border-b px-3 md:sr-only">
            <SheetTitle className="text-sm">笔记上下文</SheetTitle>
            {isMobile && <SheetClose asChild><Button variant="ghost" size="icon-sm" aria-label="收起笔记侧栏" title="收起笔记侧栏"><PanelRightClose/></Button></SheetClose>}
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{inspector}</div>
        </SheetContent>
      </Sheet>)}
    </header>
    <div className="flex min-h-0 flex-1">
      <VaultSidebar notes={notes} folders={folders} reveal={reveal} page={current} onNavigate={navigate}
        onNew={dir => openTreeForm('new', dir ?? (folders.includes('灵感') ? '灵感' : undefined))} onNewFolder={dir => openTreeForm('folder', dir)}
        onDelete={entry => { setOpenMobile(false); setDeleting(entry) }}/>
      <SidebarInset className="min-h-0 min-w-0">
        {activeDocError && <Alert variant="destructive" className="flex items-center gap-3 rounded-none">
          <CircleAlert/><AlertDescription className="flex-1">{activeDocError}</AlertDescription>
          {missingDraft && doc && <Button variant="outline" size="sm" onClick={() => {
            const url = URL.createObjectURL(new Blob([doc.text], { type: 'text/markdown;charset=utf-8' }))
            const link = document.createElement('a')
            link.href = url
            link.download = current.split('/').at(-1)!
            link.click()
            window.setTimeout(() => URL.revokeObjectURL(url), 1000)
          }}>下载草稿</Button>}
          {dirty && !missingDraft && <Button variant="outline" size="sm" disabled={saving} onClick={() => void flush()}>重试</Button>}
          <Button variant="outline" size="sm" disabled={saving} onClick={() => {
            if (dirty) setConfirmDiscard(true)
            else { reload(); void refresh() }
          }}>{missingDraft ? '放弃草稿' : '重新载入'}</Button>
        </Alert>}
        {archive ? <Suspense fallback={<div className="state">正在打开项目档案…</div>}>
          <ProjectArchive key={current} route={current} navigate={navigate}/>
        </Suspense> : <div className="flex min-h-0 flex-1">
          <div className={graph ? 'reader graph-page' : 'reader'} ref={reader} onScroll={() => {
            if (!reader.current) return
            const top = reader.current.getBoundingClientRect().top + 75
            const at = [...headings].reverse().find(h => (document.getElementById(h.id)?.getBoundingClientRect().top ?? Infinity) <= top)
            setActiveHeading(at?.id || headings[0]?.id || '')
          }}>
            <div className={graph ? 'graph-column' : 'page-column'}>
              {graph ? <header className="graph-heading">
                <span className="eyebrow" lang="en">Star map</span><h1 className="article-title">{title}</h1>
              </header> : note && doc ? <div className="eyebrow mb-3" lang="en">Note</div> :
                <header className="note-header"><h1 className="article-title">{title || '个人知识库'}</h1></header>}
              {graph ? <Suspense fallback={<div className="state">正在绘制星图…</div>}><StarMap focus={graphFocus.current} notes={notes} navigate={navigate}/></Suspense> :
                note && doc ? (note.readOnly ? <InlineNote key={current} note={note} content={doc.text} dark={dark} autoFocus={false}
                  onChange={change} onSave={flush} navigate={navigate} missing={newNote}/> :
                  <Suspense fallback={<div className="state">正在打开笔记…</div>}><RichNote key={current} note={note} notes={notes} content={doc.text}
                    dark={dark} autoFocus={newPath === current} onChange={change} onSave={flush} navigate={navigate} missing={newNote}
                    onReady={() => { if (pendingSection.current) { jumpSection(pendingSection.current); pendingSection.current = null } }}/>
                  </Suspense>) :
                <div className="state">{!loaded ? '正在打开知识库…' : note ? '正在读取笔记…' : notes.length ? '未找到这篇笔记' : '知识库中还没有笔记'}
                  {loaded && !note && <Button onClick={() => notes.length ? navigate(notes[0].path) : newNote()}>{notes.length ? '打开第一篇笔记' : '新建笔记'}</Button>}</div>}
            </div>
          </div>
          {wide && inspector && <div id="context-panel" className={`shrink-0 overflow-hidden transition-[width] duration-200 ${docked ? 'w-72' : 'w-0'}`}>
            {docked && <div className="h-full w-72 overflow-y-auto border-l bg-sidebar">{inspector}</div>}
          </div>}
        </div>}
        <footer className="statusbar">
          <span><i aria-hidden="true" className={listError ? 'size-2 bg-destructive' : loaded ? 'size-2 bg-foreground' : 'size-2 border border-current'}/>{listError ? '连接异常' : loaded ? '知识库已连接' : '连接中'}</span><Separator orientation="vertical"/>
          <span><FolderClosed/>{notes.length} 篇笔记</span><span className="status-edges"><GitFork/>{edges} 条链接</span>
          <div className="flex-1"/>{!graph && doc && note && !note.readOnly && <span role="status">{dirty ? <PencilLine/> : <CheckCheck/>}{saving ? '保存中' : dirty ? docError ? '保存失败' : '待保存' : '已保存'}</span>}
        </footer>
      </SidebarInset>
    </div>
    {dialog && <Suspense fallback={null}><NoteDialog kind={dialog.kind} initial={dialog.name}
      folders={folders} folder={dialog.dir ?? (note && !note.readOnly ? parentFolder(note.path) : '')}
      notes={notes} navigate={navigate} create={dialog.kind === 'folder' ? createFolder : create} close={() => setDialog(null)}/></Suspense>}
    {deleting && <DeleteEntryDialog entry={deleting} notes={notes} save={containsPath(deleting, current) ? flush : undefined}
      close={() => setDeleting(null)} onDeleted={() => deleted(deleting)}/>}
    <AlertDialog open={confirmDiscard} onOpenChange={setConfirmDiscard}>
      <AlertDialogContent><AlertDialogHeader><AlertDialogTitle>放弃未保存的修改？</AlertDialogTitle>
        <AlertDialogDescription>{missingDraft ? '放弃后将清除编辑器中的草稿。需要保留这份文字时，请先下载草稿。' : '这篇笔记的草稿仍在编辑器里。放弃后将恢复到已保存的版本。'}</AlertDialogDescription>
      </AlertDialogHeader><AlertDialogFooter>
        <AlertDialogCancel>继续编辑</AlertDialogCancel><AlertDialogAction onClick={() => { reload(); void refresh() }}>放弃修改</AlertDialogAction>
      </AlertDialogFooter></AlertDialogContent>
    </AlertDialog>
  </>
}
