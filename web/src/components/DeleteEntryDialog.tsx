import { useEffect, useState } from 'react'
import { api, containsPath, errorText, type Note, type TreeEntry } from '@/lib/wiki'
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription,
  AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from './ui/alert-dialog'

type Preview = { files: number; folders: number; version: string }
type Props = { entry: TreeEntry; notes: Note[]; save?: () => Promise<boolean>; close: () => void; onDeleted: () => void }

export function DeleteEntryDialog({ entry, notes, save, close, onDeleted }: Props) {
  const [preview, setPreview] = useState<Preview | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const query = new URLSearchParams(entry).toString()
  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      if (save && !await save()) throw new Error('请先处理当前笔记的保存错误。')
      return api<Preview>('/api/removal?' + query, { signal: controller.signal })
    }
    load().then(result => { if (!controller.signal.aborted) setPreview(result) })
      .catch(e => { if (!controller.signal.aborted) setError(errorText(e)) })
    return () => controller.abort()
  }, [query, save])

  async function remove() {
    if (!preview || busy) return
    setBusy(true)
    try {
      await api('/api/entry?' + query + '&version=' + encodeURIComponent(preview.version), { method: 'DELETE' })
      onDeleted()
    } catch (e) { setError(errorText(e)) }
    finally { setBusy(false) }
  }
  const folder = entry.kind === 'folder'
  const name = entry.path.split('/').pop()
  const references = notes.filter(n => !containsPath(entry, n.path) && n.links.some(link => link.path && containsPath(entry, link.path))).length
  let description = '确认后将移入知识库回收站。'
  if (folder && preview) {
    description = preview.files || preview.folders
      ? `其中的 ${preview.files} 个文件、${preview.folders} 个子目录将一起移入回收站。`
      : '这是一个空目录，确认后将移入回收站。'
  }
  return <AlertDialog open onOpenChange={open => { if (!open && !busy) close() }}>
    <AlertDialogContent><AlertDialogHeader>
      <AlertDialogTitle className="break-all">删除{folder ? '目录' : '笔记'}「{name}」？</AlertDialogTitle>
      <AlertDialogDescription asChild><div className="grid gap-2">
        <span className="break-all">{entry.path}</span>
        <span>{description}</span>
        {references > 0 && <span>另有 {references} 篇笔记引用{folder ? '此目录下的内容' : '这篇笔记'}，删除后请检查这些双链。</span>}
      </div></AlertDialogDescription>
    </AlertDialogHeader>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <AlertDialogFooter><AlertDialogCancel disabled={busy}>取消</AlertDialogCancel>
        <AlertDialogAction variant="destructive" disabled={!preview || busy || !!error} onClick={event => { event.preventDefault(); void remove() }}>
          {busy ? '正在移动…' : '移入回收站'}</AlertDialogAction></AlertDialogFooter>
    </AlertDialogContent>
  </AlertDialog>
}
