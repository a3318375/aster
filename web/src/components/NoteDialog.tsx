import { useEffect, useState } from 'react'
import { FileText, Folder, MessageSquare } from 'lucide-react'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from './ui/command'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { NativeSelect, NativeSelectOption } from './ui/native-select'
import { api, errorText, isReadOnlyPath, type Note } from '@/lib/wiki'

type Props = { kind: 'search' | 'new' | 'folder'; initial: string; folder: string; folders: string[]; notes: Note[]; close: () => void; navigate: (path: string) => void; create: (path: string, title: string) => Promise<void> }
export default function NoteDialog({ kind, initial, folder, folders, notes, close, navigate, create }: Props) {
  const [value, setValue] = useState(initial)
  const [dir, setDir] = useState(folder)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const isFolder = kind === 'folder'
  const label = isFolder ? '目录' : '笔记'
  const options = [...new Set(['', folder, ...folders].filter(path => !isReadOnlyPath(path)))].sort()
  async function submit() {
    const name = isFolder ? value.trim() : value.trim().replace(/\.md$/i, '')
    if (!name || name.startsWith('.') || /[/\\\r\n]/.test(name) || (isFolder ? name.toLowerCase() === 'agents.md' : name.toUpperCase() === 'AGENTS')) { setError('请输入有效的' + label + '名称'); return }
    setBusy(true)
    try { await create([dir, isFolder ? name : name + '.md'].filter(Boolean).join('/'), name) }
    catch (e) { setError(errorText(e)) } finally { setBusy(false) }
  }
  return <Dialog open onOpenChange={open => { if (!open && !busy) close() }}>
    {kind === 'search' ? <DialogContent className="overflow-hidden p-0" aria-describedby={undefined} showCloseButton={false}>
      <GlobalSearch notes={notes} navigate={navigate}/>
    </DialogContent> : <DialogContent aria-describedby={undefined}>
      <DialogHeader><DialogTitle>新建{label}</DialogTitle></DialogHeader>
      <form className="grid gap-5" onSubmit={e => { e.preventDefault(); if (!busy) void submit() }}>
        <div className="grid gap-2"><Label htmlFor="note-title">{label}名称</Label><Input id="note-title" autoFocus value={value} onChange={e => setValue(e.target.value)} placeholder={isFolder ? '输入目录名称' : '输入标题'} required/></div>
        <div className="grid gap-2 [&>[data-slot=native-select-wrapper]]:w-full"><Label htmlFor="note-folder">{isFolder ? '上级目录' : '保存目录'}</Label>
          <NativeSelect id="note-folder" value={dir} onChange={e => setDir(e.target.value)}>{options.map(o => <NativeSelectOption key={o} value={o}>{o || '根目录'}</NativeSelectOption>)}</NativeSelect></div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter><Button type="submit" disabled={busy || !value.trim()}>{busy ? '创建中…' : '创建' + label}</Button></DialogFooter>
      </form>
    </DialogContent>}
  </Dialog>
}

type SearchResult = {
  notes: {title: string; path: string; excerpt: string}[]
  archive: {project: number; name: string; session: number; title: string; seq: number; excerpt: string}[]
}

function GlobalSearch({notes, navigate}: Pick<Props,'notes' | 'navigate'>) {
  const [query, setQuery] = useState('')
  const [result, setResult] = useState<SearchResult>()
  const [error, setError] = useState('')
  const q = query.trim()
  useEffect(() => {
    setResult(undefined)
    setError('')
    if (!q) return
    const controller = new AbortController()
    const timer = window.setTimeout(() => {
      api<SearchResult>('/api/search?' + new URLSearchParams({q}), {signal: controller.signal})
        .then(data => { if (!controller.signal.aborted) setResult(data) })
        .catch(e => { if (!controller.signal.aborted) setError(errorText(e)) })
    }, 180)
    return () => { clearTimeout(timer); controller.abort() }
  }, [q])
  const pages = q ? result?.notes : notes.map(n => ({...n, excerpt: n.path}))
  return <>
    <DialogTitle className="sr-only">全局搜索</DialogTitle>
    <Command label="全局搜索" shouldFilter={false}>
      <CommandInput autoFocus maxLength={200} value={query} onValueChange={setQuery} placeholder="搜索笔记、项目和对话…" aria-label="搜索笔记、项目和对话"/>
      <CommandList className="max-h-[min(60dvh,32rem)]">
        <CommandEmpty>{error || (q && !result ? '搜索中…' : '没有找到匹配项')}</CommandEmpty>
        {!!pages?.length && <CommandGroup heading="笔记">{pages.map(n =>
          <CommandItem key={n.path} value={n.path} onSelect={() => navigate(n.path)} className="gap-3 px-3 py-2">
            <FileText/><span className="min-w-0"><span className="block truncate text-base">{n.title}</span><span className="block truncate text-sm text-muted-foreground">{n.excerpt}</span></span>
          </CommandItem>)}</CommandGroup>}
        {!!result?.archive.length && <CommandGroup heading="项目与对话">{result.archive.map(hit => {
          const path = ['projects', hit.project, hit.session, hit.seq].filter(Boolean).join('/')
          return <CommandItem key={path} value={path} onSelect={() => navigate(path)} className="gap-3 px-3 py-2">
            {hit.session ? <MessageSquare/> : <Folder/>}
            <span className="min-w-0">
              <span className="block truncate text-base">{hit.name}{hit.session ? ' · '+hit.title : ''}</span>
              {hit.excerpt && <span className="line-clamp-2 break-all text-sm text-muted-foreground">{hit.excerpt}</span>}
            </span>
          </CommandItem>
        })}</CommandGroup>}
      </CommandList>
    </Command>
  </>
}
