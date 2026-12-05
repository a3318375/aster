import { useEffect, useState, type ReactNode } from 'react'
import { Archive, BookOpen, ChevronLeft, ChevronRight, Folder, FolderPlus, Pencil, Plus, Search, Upload } from 'lucide-react'
import { api, errorText, noteHref } from '@/lib/wiki'
import { ArchiveDialog, type Project } from './ArchiveDialog'
import { Button } from './ui/button'
import { Card } from './ui/card'
import { Badge } from './ui/badge'
import { Input } from './ui/input'
import { Alert, AlertDescription } from './ui/alert'
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group'

type Session = { id: number; agent: string; sessionId: string; title: string; started: string; archived: string; records: number; messages: number }
type Message = { seq: number; kind: string; role: string; text: string; at: string }
type Catalog = { projects: Project[]; canDiscover: boolean }
type Detail = { project: Project; sessions: Session[] }
type Transcript = { project: Project; session: Session; messages: Message[]; next: number }
const date = (value: string) => value && (Number.isNaN(Date.parse(value)) ? value : new Date(value).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' }))
const agentName = (name: string) => ({ codex: 'Codex', pi: 'Pi' }[name] ?? name)
const roleName = (name: string) => ({ user: '用户', assistant: '助手', developer: '开发者', system: '系统', toolResult: '工具结果' }[name] ?? name)
function ProjectLink({ route, children }: { route: string; children: ReactNode }) {
  return <a href={'#' + route} className="group flex min-w-0 items-center justify-between gap-3 px-4 py-3.5 hover:bg-muted focus-visible:bg-muted focus-visible:outline-ring sm:px-5">
    <div className="min-w-0">{children}</div><ChevronRight className="size-4 shrink-0 text-muted-foreground"/></a>
}
function Empty({ children }: {children: ReactNode}) {
  return <Card className="items-center gap-3 border-dashed bg-background px-5 py-10 text-center text-sm text-muted-foreground shadow-none"><Archive className="size-5"/>{children}</Card>
}
function Listing({ children }: {children: ReactNode}) {
  return <Card className="gap-0 divide-y overflow-hidden bg-background py-0 shadow-none">{children}</Card>
}
function useArchiveData<T>(url: string, revision: number) {
  const [response, setResponse] = useState<{url: string; data: T} | null>(null)
  const [error, setError] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    setError('')
    api<T>(url, {signal: controller.signal}).then(data => {
      if (!controller.signal.aborted) setResponse({url, data})
    }).catch(e => { if (!controller.signal.aborted) setError(errorText(e)) })
    return () => controller.abort()
  }, [url, revision])
  return { data: response?.url === url ? response.data : null, error }
}

export default function ProjectArchive({route, navigate}: {route: string; navigate: (path: string) => void}) {
  const [,projectID, sessionID] = route.split('/')
  const [revision, refresh] = useState(0)
  const [query, setQuery] = useState('')
  const [dialog, setDialog] = useState<'project' | 'import' | null>(null)
  const [notice, setNotice] = useState('')
  const [discovering, setDiscovering] = useState(false)
  const [discoveryError, setDiscoveryError] = useState('')
  const [all, setAll] = useState(false)
  const [pages, setPages] = useState([0])
  const offset = pages.at(-1)!
  const projectRoute = 'projects/' + projectID
  const url = sessionID ? `/api/${projectRoute}/sessions/${sessionID}?after=${offset}&all=${Number(all)}`
    : projectID ? `/api/${projectRoute}?after=${offset}` : '/api/projects'
  const {data, error} = useArchiveData<Catalog | Detail | Transcript>(url, revision)
  const catalog = data && 'projects' in data ? data : null
  const project = data && 'project' in data ? data.project : undefined
  const detail = data && 'sessions' in data ? data : null
  const transcript = data && 'session' in data ? data : null
  const session = transcript?.session
  const filtered = catalog?.projects.filter(p => [p.name, p.folder, p.summary].join('\n').toLowerCase().includes(query.trim().toLowerCase()))
  const next = transcript?.next || (detail && (offset + detail.sessions.length < detail.project.sessions) ? offset + detail.sessions.length : 0)
  async function discover() {
    setDiscovering(true); setDiscoveryError(''); setNotice('')
    try {
      const result = await api<{added: number}>('/api/projects/discover', {method: 'POST'})
      setNotice(result.added ? `已登记 ${result.added} 个项目` : '目录中的项目均已登记'); refresh(n => n + 1)
    } catch(e) { setDiscoveryError(errorText(e)) } finally { setDiscovering(false) }
  }
  function saved(id: number, status: string) {
    setDialog(null)
    if (!projectID) { navigate('projects/' + id); return }
    setPages([0]); setNotice(status); refresh(n => n + 1)
  }
  return <div className="min-h-0 flex-1 overflow-y-auto" key={route}>
    <section className="mx-auto grid w-full max-w-5xl gap-6 px-5 py-7 sm:px-10 sm:py-12" aria-label="项目档案">
      {projectID && <nav aria-label="项目档案路径" className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
        <a className="hover:underline" href="#projects">项目档案</a>
        {sessionID && <><ChevronRight className="size-3.5"/><a className="hover:underline" href={'#'+projectRoute}>{project?.name || '项目'}</a></>}
      </nav>}
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0 flex-1 basis-52">
          <h1 className="text-3xl font-semibold tracking-tight [overflow-wrap:anywhere]">{session?.title || project?.name || (projectID ? '项目详情' : '项目档案')}</h1>
          {project && !session && <p className="mt-2 break-all text-sm text-muted-foreground">{project.folder}</p>}
          {session && <p className="mt-2 break-all text-sm text-muted-foreground">{agentName(session.agent)} · {date(session.started || session.archived)} · 会话 ID <code>{session.sessionId}</code></p>}
        </div>
        {!projectID && <div className="flex flex-wrap gap-2">
          {catalog?.canDiscover && <Button variant="outline" disabled={discovering} onClick={discover}><FolderPlus/>从目录登记</Button>}
          <Button onClick={() => setDialog('project')}><Plus/>登记项目</Button>
        </div>}
        {detail && <div className="flex flex-wrap gap-2"><Button variant="outline" onClick={() => setDialog('project')}><Pencil/>编辑资料</Button>
          <Button onClick={() => setDialog('import')}><Upload/>归档会话</Button></div>}
      </header>
      {notice && <p role="status" className="text-sm text-muted-foreground">{notice}</p>}
      {(error || discoveryError) && <Alert variant="destructive"><AlertDescription>{error || discoveryError}
        {error && <Button variant="outline" size="sm" onClick={() => refresh(n => n + 1)}>重新加载</Button>}</AlertDescription></Alert>}
      {!data && !error && <p role="status" className="text-muted-foreground">正在读取档案…</p>}
      {catalog && <>
        {catalog.projects.length > 0 && <div className="relative">
          <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground"/>
          <Input className="pl-9" aria-label="搜索项目" placeholder="搜索项目名称、目录或简介" value={query} onChange={e => setQuery(e.target.value)}/>
        </div>}
        {filtered?.length ? <Listing>{filtered.map(p => <ProjectLink key={p.id} route={'projects/'+p.id}>
          <div className="flex items-center gap-2"><Folder className="size-4 shrink-0 text-muted-foreground"/><span className="truncate font-medium">{p.name}</span></div>
          <p className="mt-1 truncate text-sm text-muted-foreground">{p.summary || p.folder}</p>
          <p className="mt-2 text-xs text-muted-foreground">{p.sessions} 个会话 · {p.messages} 条消息{p.recent && ' · 最近归档 '+date(p.recent)}</p>
        </ProjectLink>)}</Listing> : <Empty>{catalog.projects.length ? '没有匹配的项目' : '还没有项目档案。登记一个项目目录即可开始。'}</Empty>}
      </>}
      {detail && <>
        {(project?.summary || project?.wikiPath) && <div className="grid gap-2">
          {project.summary && <p className="whitespace-pre-wrap break-words">{project.summary}</p>}
          {project.wikiPath && <div className="flex items-center gap-2 break-all text-sm text-muted-foreground"><BookOpen className="size-4 shrink-0"/>{project.wikiPath.endsWith('.md')
            ? <a className="underline underline-offset-4" href={noteHref(project.wikiPath)}>{project.wikiPath}</a> : project.wikiPath}</div>}
        </div>}
        <div><h2 className="mb-3 font-semibold">会话 <span className="ml-1 font-normal text-muted-foreground">{detail.project.sessions}</span></h2>
          {detail.sessions.length ? <Listing>{detail.sessions.map(s => <ProjectLink key={s.id} route={projectRoute+'/'+s.id}>
            <p className="line-clamp-2 break-words font-medium">{s.title}</p>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground"><Badge variant="secondary">{agentName(s.agent)}</Badge>{s.messages} 条消息 · {date(s.started || s.archived)}</div>
          </ProjectLink>)}</Listing> : <Empty>这个项目还没有归档会话。</Empty>}
        </div>
      </>}
      {sessionID && <ToggleGroup aria-label="记录视图" type="single" variant="outline" value={all ? 'all' : 'dialogue'} onValueChange={v => {
        if (v) {setPages([0]); setAll(v === 'all')}
      }}><ToggleGroupItem value="dialogue">对话</ToggleGroupItem><ToggleGroupItem value="all">原始记录</ToggleGroupItem></ToggleGroup>}
      {transcript && (transcript.messages.length ? <div className="divide-y border-y">{transcript.messages.map(m =>
        <article key={m.seq} className="min-w-0 py-5"><div className="mb-2 flex flex-wrap items-center gap-3">
          <span className="text-sm font-semibold">{roleName(m.role)}</span><span className="text-xs text-muted-foreground">#{m.seq} · {date(m.at)}</span></div>
          <pre className={'whitespace-pre-wrap [overflow-wrap:anywhere] ' + (all || m.kind === 'tool' ? 'rounded-md bg-muted p-3 text-sm' : 'font-sans leading-7')}>{m.text}</pre>
        </article>)}</div> : <Empty>此页没有对话，可切换到原始记录。</Empty>)}
      {(pages.length > 1 || next > 0) && <nav className="flex justify-end gap-2" aria-label="档案分页">
        <Button variant="outline" size="sm" disabled={pages.length === 1} onClick={() => setPages(old => old.slice(0,-1))}><ChevronLeft/>上一页</Button>
        <Button variant="outline" size="sm" disabled={!next} onClick={() => setPages(old => [...old,next])}>下一页<ChevronRight/></Button></nav>}
      {dialog && <ArchiveDialog mode={dialog} project={project} close={() => setDialog(null)} saved={saved}/>}
    </section>
  </div>
}
