import { useEffect, useState, type ReactNode } from 'react'
import { Archive, BookOpen, ChevronLeft, ChevronRight, FolderPlus, Pencil, Plus, Search, Upload } from 'lucide-react'
import { api, errorText, fileName, noteHref } from '@/lib/wiki'
import { ArchiveAction, ArchiveDialog, type Project } from './ArchiveDialog'
import { Button } from './ui/button'
import { Card } from './ui/card'
import { Badge } from './ui/badge'
import { Input } from './ui/input'
import { Alert, AlertDescription } from './ui/alert'
import ArchiveConversation from './ArchiveConversation'
import { agentName, archiveDate as date, type ArchiveSession } from '@/lib/archive'

type Catalog = { projects: Project[]; canDiscover: boolean }
type Detail = { project: Project; sessions: ArchiveSession[] }
function ProjectLink({ route, id, children }: { route: string; id: number; children: ReactNode }) {
  return <a href={'#' + route} className="archive-row group hover:bg-muted focus-visible:bg-muted focus-visible:outline-ring">
    <Badge variant="record">#{String(id).padStart(3, '0')}</Badge>
    {children}
    <ChevronRight className="size-4 shrink-0 text-muted-foreground"/>
  </a>
}
function Empty({ children }: {children: ReactNode}) {
  return <Card className="items-center gap-3 border-dashed bg-background px-5 py-10 text-center text-sm text-muted-foreground shadow-none"><Archive className="size-5"/>{children}</Card>
}
function Listing({ children, projects }: {children: ReactNode; projects?: boolean}) {
  return <div className="archive-list min-w-0 divide-y border-y border-t-2 border-t-foreground">
    <div aria-hidden="true" className="archive-row archive-columns text-xs font-medium text-muted-foreground">
      <span>编号</span><span>{projects ? '项目' : '会话标题'}</span>
      <div className="archive-stats">
        <span>{projects ? '会话数' : '助手'}</span><span>消息数</span><span>{projects ? '最近归档' : '会话时间'}</span>
      </div>
    </div>
    {children}
  </div>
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
  const [,projectID, sessionID, seq] = route.split('/')
  if (sessionID) return <ArchiveConversation key={route} projectID={projectID} sessionID={sessionID} focus={Number(seq) || 0}/>
  return <ProjectListing key={route} projectID={projectID} navigate={navigate}/>
}
function ProjectListing({projectID, navigate}: {projectID?: string; navigate: (path: string) => void}) {
  const [revision, refresh] = useState(0)
  const [query, setQuery] = useState('')
  const [dialog, setDialog] = useState<'project' | 'import' | null>(null)
  const [notice, setNotice] = useState('')
  const [discovering, setDiscovering] = useState(false)
  const [discoveryError, setDiscoveryError] = useState('')
  const [other, setOther] = useState(false)
  const [pages, setPages] = useState([0])
  const offset = pages.at(-1)!
  const projectRoute = 'projects/' + projectID
  const url = projectID ? `/api/${projectRoute}?after=${offset}&other=${other ? 1 : 0}` : '/api/projects'
  const {data, error} = useArchiveData<Catalog | Detail>(url, revision)
  const catalog = data && 'projects' in data ? data : null
  const project = data && 'project' in data ? data.project : undefined
  const detail = data && 'sessions' in data ? data : null
  const filtered = catalog?.projects.filter(p => [p.name, p.summary].join('\n').toLowerCase().includes(query.trim().toLowerCase()))
  const total = detail && (other ? detail.project.other : detail.project.sessions)
  const next = detail && offset + detail.sessions.length < (total || 0) ? offset + detail.sessions.length : 0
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
    setOther(false); setPages([0]); setNotice(status); refresh(n => n + 1)
  }
  return <div className="min-h-0 flex-1 overflow-y-auto">
    <section className="archive-page" aria-label="项目档案">
      {projectID && <nav aria-label="项目档案路径" className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
        <a className="hover:underline" href="#projects">项目档案</a>
      </nav>}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 flex-1 basis-52">
          <div className="eyebrow mb-3" lang="en">{projectID ? 'Project' : 'Project archive'}</div>
          <h1 className="article-title">{project?.name || (projectID ? '项目详情' : '项目档案')}</h1>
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
        {catalog.projects.length > 0 && <div className="flex min-w-0 items-center justify-between gap-3">
          <div className="relative w-full max-w-sm">
            <Search className="pointer-events-none absolute top-2.5 left-3 size-4 text-muted-foreground"/>
            <Input className="bg-muted/50 pl-9 shadow-none" aria-label="搜索项目" placeholder="搜索项目名称或简介" value={query} onChange={e => setQuery(e.target.value)}/>
          </div>
          <span className="shrink-0 font-display text-sm text-muted-foreground tabular-nums" role="status">{filtered?.length} 个项目</span>
        </div>}
        {filtered?.length ? <Listing projects>{filtered.map(p => <ProjectLink key={p.id} id={p.id} route={'projects/'+p.id}>
          <div className="min-w-0"><p className="truncate font-display text-lg font-semibold">{p.name}</p>
            {p.summary && <p className="mt-1 truncate text-sm text-muted-foreground">{p.summary}</p>}
          </div>
          <div className="archive-stats">
            <span>{p.sessions}<span className="archive-unit"> 个会话</span></span>
            <span>{p.messages}<span className="archive-unit"> 条消息</span></span>
            {p.recent ? <time dateTime={p.recent}><span className="sr-only">最近归档 </span>{date(p.recent)}</time> : <span>—</span>}
          </div>
        </ProjectLink>)}</Listing> : <Empty>{catalog.projects.length ? '没有匹配的项目' : '还没有项目档案。登记一个项目目录即可开始。'}</Empty>}
      </>}
      {detail && <>
        {(project?.summary || project?.wikiPath) && <div className="grid gap-2">
          {project.summary && <p className="whitespace-pre-wrap break-words">{project.summary}</p>}
          {project.wikiPath && <div className="flex items-center gap-2 break-all text-sm text-muted-foreground"><BookOpen className="size-4 shrink-0"/>{project.wikiPath.endsWith('.md')
            ? <a className="underline underline-offset-4" href={noteHref(project.wikiPath)}>{fileName(project.wikiPath)}</a> : fileName(project.wikiPath)}</div>}
        </div>}
        <div><div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">{other ? '子会话与未完成记录' : '会话'} <span className="ml-1 font-normal text-muted-foreground">{total}</span></h2>
          {detail.project.other > 0 && <Button size="sm" variant="ghost" onClick={() => { setOther(!other); setPages([0]) }}>
            {other ? '查看主会话' : '子会话与未完成记录 · '+detail.project.other}</Button>}
          </div>
          {detail.sessions.length ? <Listing>{detail.sessions.map(s => <ProjectLink key={s.id} id={s.id} route={projectRoute+'/'+s.id}>
            <div className="min-w-0"><p className="line-clamp-2 break-words font-medium">{s.title}</p>
              {(s.kind === 'child' || s.incomplete || s.children > 0) && <p className="mt-1 text-sm text-muted-foreground">{s.kind === 'child' && '子会话 '}{s.incomplete && '未完成 '}{s.children > 0 && s.children+' 条子会话'}</p>}
            </div>
            <div className="archive-stats">
              <span><Badge variant="secondary">{agentName(s.agent)}</Badge></span>
              <span>{s.messages}<span className="archive-unit"> 条消息</span></span>
              <time dateTime={s.started || s.archived}>{date(s.started || s.archived)}</time>
            </div>
          </ProjectLink>)}</Listing> : <Empty>暂无可显示的主会话。</Empty>}
        </div>
      </>}
      {(pages.length > 1 || next > 0) && <nav className="flex justify-end gap-2" aria-label="档案分页">
        <Button variant="outline" size="sm" disabled={pages.length === 1} onClick={() => setPages(old => old.slice(0,-1))}><ChevronLeft/>上一页</Button>
        <Button variant="outline" size="sm" disabled={!next} onClick={() => setPages(old => [...old,next])}>下一页<ChevronRight/></Button></nav>}
      {detail && <div className="flex justify-end gap-2 text-muted-foreground">
        <ArchiveAction project={detail.project}/>
        {!detail.project.sessions && !detail.project.other && <ArchiveAction project={detail.project} remove/>}
      </div>}
      {dialog && <ArchiveDialog mode={dialog} project={project} close={() => setDialog(null)} saved={saved}/>}
    </section>
  </div>
}
