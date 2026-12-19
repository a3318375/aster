export type ArchiveSession = { id: number; agent: string; sessionId: string; title: string; started: string; archived: string; kind: 'main' | 'child' | 'review'; incomplete: boolean; children: number; records: number; messages: number }

const dateFormat = new Intl.DateTimeFormat('zh-CN', {
  year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
})
export const archiveDate = (value: string) => value && (Number.isNaN(Date.parse(value)) ? value : dateFormat.format(new Date(value)).replaceAll('/', '.'))
export const agentName = (name: string) => ({ codex: 'Codex', pi: 'Pi' }[name] ?? name)
