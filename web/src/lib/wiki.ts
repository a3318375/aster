export type Link = { target: string; path?: string }
export type Note = {
  path: string
  title: string
  updated: string
  version: string
  links: Link[]
  readOnly: boolean
}
export type VaultTree = { notes: Note[]; folders: string[] }
export type TreeEntry = { kind: 'folder' | 'note'; path: string }
export const parentFolder = (path: string) => path.split('/').slice(0, -1).join('/')
export const isReadOnlyPath = (path: string) => path.split('/', 1)[0].toLowerCase() === 'raw'
export const containsPath = (entry: TreeEntry, path: string) =>
  path === entry.path || (entry.kind === 'folder' && path.startsWith(entry.path + '/'))

export type Document = { content: string; version: string }
export type Heading = { text: string; id: string; depth: number }

export async function api<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init)
  if (!response.ok) {
    const problem = await response.json().catch(() => null)
    throw new Error(problem?.error || `请求失败（${response.status}）`)
  }
  return response.json() as Promise<T>
}
export function writeNote(path: string, content: string, version?: string) {
  return api<Document>(version ? '/api/note' : '/api/notes', {
    method: version ? 'PUT' : 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ path, content, version }),
  })
}
export const startNote = 'wiki/index.md'
export const fileName = (path: string) => path.split('/').pop()!.replace(/\.md$/i, '')
export const category = (n: Note) => n.readOnly ? '原始资料' : n.path.split('/').at(-2) || '知识库'
export const noteHref = (path: string) => '#note=' + encodeURIComponent(path)
export const isArchivePage = (path: string) => /^projects(?:\/[1-9]\d*){0,2}$/.test(path)
export function pageHref(path: string) {
  if (isArchivePage(path) || path === 'graph') return '#' + path
  return path ? noteHref(path) : location.pathname + location.search
}
export function locationPage() {
  const route = location.hash.slice(1)
  if (isArchivePage(route)) return route
  if (location.hash === '#graph') return 'graph'
  return new URLSearchParams(location.hash.slice(1)).get('note') || ''
}
export const errorText = (error: unknown) => error instanceof Error ? error.message : '操作失败'
export function connected(notes: Note[], path: string): Note[] {
  const out = new Set(notes.find(n => n.path === path)?.links.map(l => l.path))
  return notes.filter(n => n.path !== path && (out.has(n.path) || n.links.some(l => l.path === path)))
}
