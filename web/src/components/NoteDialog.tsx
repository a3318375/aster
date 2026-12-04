import { useState } from 'react'
import { FileText } from 'lucide-react'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from './ui/dialog'
import { Command, CommandEmpty, CommandInput, CommandItem, CommandList } from './ui/command'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'
import { NativeSelect, NativeSelectOption } from './ui/native-select'
import { errorText, isReadOnlyPath, type Note } from '@/lib/wiki'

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
      <DialogTitle className="sr-only">搜索笔记</DialogTitle>
      <Command label="搜索笔记"><CommandInput autoFocus placeholder="按标题或路径搜索…" aria-label="搜索标题或路径"/>
        <CommandList className="max-h-[min(55dvh,26rem)]"><CommandEmpty>没有找到匹配的笔记</CommandEmpty>
          {notes.map(n => <CommandItem key={n.path} value={n.path} keywords={[n.title]} onSelect={() => navigate(n.path)} className="gap-3 px-3 py-2">
            <FileText/><span className="min-w-0"><span className="block truncate text-base">{n.title}</span><span className="block truncate text-sm text-muted-foreground">{n.path}</span></span>
          </CommandItem>)}
        </CommandList>
      </Command>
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
