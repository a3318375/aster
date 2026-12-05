import { useState, type FormEvent } from 'react'
import { api, errorText } from '@/lib/wiki'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle, DialogDescription } from './ui/dialog'
import { Button } from './ui/button'
import { Input } from './ui/input'
import { Label } from './ui/label'

export type Project = {
  id: number; folder: string; name: string; summary: string; wikiPath: string
  sessions: number; messages: number; recent: string
}
type Props = { mode: 'project' | 'import'; project?: Project; close: () => void; saved: (id: number, status: string) => void }
export function ArchiveDialog({ mode, project, close, saved }: Props) {
  const [file, setFile] = useState<File>()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const importing = mode === 'import'
  const title = importing ? '归档会话' : project ? '编辑项目资料' : '登记项目'
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (busy) return
    setError(''); setBusy(true)
    const form = new FormData(event.currentTarget)
    try {
      if (importing && project) {
        if (!file) throw new Error('请选择会话文件')
        if (file.size > 128 * 1024 * 1024) throw new Error('单个文件最大为 128 MiB')
        const result = await api<{added: number}>(`/api/projects/${project.id}/sessions`, {
          method: 'POST', headers: { 'Content-Type': 'application/x-ndjson' }, body: file,
        })
        saved(project.id, result.added ? `已归档 ${result.added} 条新记录` : '会话已是最新版本')
      } else {
        const result = await api<{id: number}>(project ? '/api/projects/' + project.id : '/api/projects', {
          method: project ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(Object.fromEntries(form)),
        })
        saved(result.id, '项目资料已保存')
      }
    } catch (e) { setError(errorText(e)) } finally { setBusy(false) }
  }
  return <Dialog open onOpenChange={open => { if (!open && !busy) close() }}>
    <DialogContent showCloseButton={!busy}>
      <DialogHeader><DialogTitle>{title}</DialogTitle>
        <DialogDescription>{importing
          ? `为「${project?.name}」选择 Pi 或 Codex 的 JSONL 会话文件。再次选择同一文件会补上新增记录。`
          : '每个项目文件夹对应一份档案。'}</DialogDescription>
      </DialogHeader>
      <form onSubmit={submit} className="grid gap-4">
        {importing ? <div className="grid gap-2"><Label htmlFor="session-file">会话文件</Label>
          <Input type="file" id="session-file" accept=".jsonl,.ndjson" required onChange={e => setFile(e.target.files?.[0])}/></div> : <>
          <div className="grid gap-2"><Label htmlFor="project-folder">服务器项目目录</Label>
            <Input id="project-folder" name="folder" placeholder="/path/to/projects/my-app" defaultValue={project?.folder} required readOnly={!!project}/></div>
          <div className="grid gap-2"><Label htmlFor="project-name">项目名称</Label>
            <Input id="project-name" name="name" placeholder="默认使用文件夹名称" defaultValue={project?.name}/></div>
          <div className="grid gap-2"><Label htmlFor="project-summary">项目简介</Label>
            <Input id="project-summary" name="summary" defaultValue={project?.summary}/></div>
          <div className="grid gap-2"><Label htmlFor="project-wiki">关联 Wiki 路径（可选）</Label>
            <Input id="project-wiki" name="wikiPath" placeholder="wiki/projects/my-app.md" defaultValue={project?.wikiPath}/></div>
        </>}
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
        <DialogFooter><Button type="button" variant="outline" disabled={busy} onClick={close}>取消</Button>
          <Button type="submit" disabled={busy || (importing && !file)}>{busy ? '保存中…' : importing ? '归档' : '保存'}</Button></DialogFooter>
      </form>
    </DialogContent>
  </Dialog>
}
