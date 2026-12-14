export type ArchiveSession = { id: number; agent: string; sessionId: string; title: string; started: string; archived: string; kind: 'main' | 'child' | 'review'; incomplete: boolean; children: number; records: number; messages: number }

export const archiveDate = (value: string) => value && (Number.isNaN(Date.parse(value)) ? value : new Date(value).toLocaleString('zh-CN', { dateStyle: 'short', timeStyle: 'short' }))
export const agentName = (name: string) => ({ codex: 'Codex', pi: 'Pi' }[name] ?? name)
