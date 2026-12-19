import { ArchiveAction } from './ArchiveDialog'
import { memo, useEffect, useRef, useState, type RefObject } from 'react'
import { ChevronDown, ChevronRight } from 'lucide-react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { api, errorText } from '@/lib/wiki'
import { cn } from '@/lib/utils'
import { agentName, archiveDate, type ArchiveSession } from '@/lib/archive'
import { Button } from './ui/button'
import { Badge } from './ui/badge'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from './ui/collapsible'
import { ToggleGroup, ToggleGroupItem } from './ui/toggle-group'

type Message = { seq: number; kind: string; role: string; text: string; at: string }
type Header = { project: {id: number; name: string}; session: ArchiveSession; children: ArchiveSession[] | null }
type Transcript = Header & { messages: Message[]; next: number }
const roles: Record<string, string> = { user: '用户', assistant: '助手', developer: '开发者', system: '系统' }
const markdownComponents = {
  img: ({alt}: {alt?: string}) => <span>{alt || '图片'}</span>,
  table: ({children}: {children?: React.ReactNode}) => <div className="overflow-x-auto"><table>{children}</table></div>,
}
const rawText = 'max-h-96 overflow-auto whitespace-pre-wrap bg-muted px-3 py-2 font-mono text-sm [overflow-wrap:anywhere]'

// Adapted from beUI Message and Message Bubble (see licenses/beui.txt).
const MessageRow = memo(function MessageRow({message: m, agent, raw, path, selected}: {message: Message; agent: string; raw: boolean; path: string; selected: boolean}) {
  const user = m.role === 'user'
  const speaker = m.role === 'assistant' ? agentName(agent) : roles[m.role] || m.role
  const time = m.at && <time dateTime={m.at}>{archiveDate(m.at)}</time>
  if (raw) return <article data-anchor={selected ? 'selected' : undefined} className="grid min-w-0 gap-1.5">
    <header className="flex flex-wrap items-center gap-2 font-display text-xs text-muted-foreground tabular-nums">
      <Badge variant={selected ? 'default' : 'secondary'} className={selected ? 'bg-marker text-marker-foreground' : undefined}>#{m.seq}</Badge>{m.role} {time}
    </header>
    <pre className={rawText}>{m.text}</pre>
  </article>
  if (m.kind === 'tool' || m.role === 'developer' || m.role === 'system') return <Collapsible>
    <CollapsibleTrigger asChild><Button variant="ghost" size="sm" className="max-w-full gap-1.5 text-muted-foreground [&[aria-expanded=true]>svg]:rotate-180">
      <ChevronDown/>{m.kind === 'tool' ? '工具记录' : speaker}{time}</Button></CollapsibleTrigger>
    <CollapsibleContent><pre className={rawText}>{m.text}</pre></CollapsibleContent>
  </Collapsible>
  return <article data-anchor={selected ? 'selected' : undefined} data-slot="message" data-from={m.role} className={cn('flex min-w-0 flex-col gap-1.5', user ? 'items-end' : 'items-start')}>
    <header className="flex flex-wrap items-center gap-2 font-display text-xs text-muted-foreground tabular-nums">
      <Badge variant="record" asChild>
        <a aria-current={selected ? 'location' : undefined} title="此条消息的永久链接" href={path+'/'+m.seq}>#{m.seq}</a>
      </Badge>
      <span className="text-sm font-semibold text-foreground">{speaker}</span>{time}
    </header>
    <div data-slot="message-bubble-content" className={cn('min-w-0 max-w-[96%] leading-7 [overflow-wrap:anywhere] sm:max-w-[85%]',
      selected && 'border-l-3 border-foreground pl-3', user ? 'bg-secondary px-4 py-2.5 whitespace-pre-wrap' : 'archive-markdown')}>
      {user ? m.text : <Markdown remarkPlugins={[remarkGfm]} components={markdownComponents}>{m.text}</Markdown>}
    </div>
  </article>
})

function TranscriptFeed({url, raw, viewport, onHeader, focus, path}: {
  url: string; focus: number; path: string; raw: boolean; viewport: RefObject<HTMLDivElement | null>; onHeader: (header: Header) => void
}) {
  const [messages, setMessages] = useState<Message[]>([])
  const [agent, setAgent] = useState('')
  const start = Math.max(0, focus - 1)
  const [after, setAfter] = useState<number | null>(start)
  const positioned = useRef(false)
  useEffect(() => {
    if (!focus || positioned.current || !messages.length) return
    const anchor = viewport.current?.querySelector('[data-anchor=selected]')
    anchor?.scrollIntoView({block: 'center'})
    positioned.current = true
  }, [messages, focus, viewport])
  const [next, setNext] = useState(0)
  const [error, setError] = useState('')
  const sentinel = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (after === null) return
    const controller = new AbortController()
    api<Transcript>(url + '?' + new URLSearchParams({after: String(after), all: raw ? '1' : '0'}), {signal: controller.signal})
      .then(page => {
        if (controller.signal.aborted) return
        if (after === start) {
          onHeader({project: page.project, session: page.session, children: page.children})
          setAgent(page.session.agent)
        }
        setMessages(previous => [...previous, ...page.messages])
        setNext(page.next)
        setAfter(null)
      }).catch(e => {
        if (controller.signal.aborted) return
        setError(errorText(e))
        setNext(after)
        setAfter(null)
      })
    return () => controller.abort()
  }, [url, raw, after, onHeader, start])
  useEffect(() => {
    if (after !== null || error || !next || !sentinel.current || !viewport.current) return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry.isIntersecting) setAfter(next)
    }, {root: viewport.current, rootMargin: '0px 0px 240px'})
    observer.observe(sentinel.current)
    return () => observer.disconnect()
  }, [after, next, error, viewport])
  return <>
    {focus > 0 && <a className="text-sm text-muted-foreground hover:underline" href={path}>从头阅读</a>}
    {focus > 0 && after === null && !error && messages[0]?.seq !== focus && <p role="status">这条记录未在当前对话中显示，可查看原始记录。</p>}
    <div className="grid min-w-0 gap-5">{messages.map(m => <MessageRow key={m.seq} message={m} agent={agent} raw={raw} selected={m.seq === focus} path={path}/>)}</div>
    <div ref={sentinel} className="text-center text-sm text-muted-foreground" aria-live="polite">
      {error && <p role="alert" className="mb-2 text-destructive">{error}</p>}
      {after !== null ? '正在读取记录…' : (error || next) ? <Button variant="ghost" onClick={() => {setError(''); setAfter(next)}}>{error ? '重试' : '继续加载'}</Button>
        : messages.length === 0 ? (raw ? '没有原始记录' : '没有对话，可切换到原始记录。') : null}
    </div>
  </>
}

export default function ArchiveConversation({projectID, sessionID, focus}: {projectID: string; sessionID: string; focus: number}) {
  const [header, setHeader] = useState<Header | null>(null)
  const [raw, setRaw] = useState(false)
  const viewport = useRef<HTMLDivElement>(null)
  return <div ref={viewport} className="min-h-0 flex-1 overflow-y-auto">
    <section aria-label="会话档案" className="archive-page">
      <nav aria-label="项目档案路径" className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground">
        <a className="hover:underline" href="#projects">项目档案</a><ChevronRight className="size-3.5"/>
        <a className="hover:underline" href={'#projects/'+(header?.project.id ?? projectID)}>{header?.project.name || '项目'}</a></nav>
      {header && <header className="min-w-0"><div className="eyebrow mb-3" lang="en">Conversation</div>
        <h1 className="article-title">{header.session.title}</h1>
        <p className="mt-3 break-all font-display text-sm text-muted-foreground tabular-nums">{agentName(header.session.agent)} · {archiveDate(header.session.started || header.session.archived)} · 会话 ID <code>{header.session.sessionId}</code></p></header>}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b pb-4"><ToggleGroup aria-label="记录视图" type="single" variant="outline" value={raw ? 'all' : 'dialogue'} onValueChange={value => {
        if (value) {setRaw(value === 'all'); viewport.current?.scrollTo(0,0)}
      }}><ToggleGroupItem value="dialogue">对话</ToggleGroupItem><ToggleGroupItem value="all">原始记录</ToggleGroupItem></ToggleGroup>
      {header && header.session.kind === 'main' && <ArchiveAction project={header.project} session={header.session.id}/>}</div>
      {!!header?.children?.length && <Collapsible>
        <CollapsibleTrigger asChild><Button size="sm" variant="ghost"><ChevronDown/>子会话与审查记录 · {header.children.length}</Button></CollapsibleTrigger>
        <CollapsibleContent className="grid gap-2 py-2">{header.children.map(child =>
          <a key={child.id} className="truncate text-sm hover:underline" href={'#projects/'+header.project.id+'/'+child.id}>{child.title} · #{child.id} · {archiveDate(child.started || child.archived)}</a>
        )}</CollapsibleContent>
      </Collapsible>}
      <TranscriptFeed key={String(raw)} focus={focus} path={'#projects/'+(header?.project.id ?? projectID)+'/'+sessionID} url={`/api/projects/${projectID}/sessions/${sessionID}`} raw={raw} viewport={viewport} onHeader={setHeader}/>
    </section>
  </div>
}
