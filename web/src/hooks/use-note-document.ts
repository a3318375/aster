import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errorText, writeNote, type Document, type Note } from '@/lib/wiki'

type OpenNote = { note: Note; saved: Document; text: string }

// Serialize writes against the last acknowledged file version while the user keeps typing.
export function useNoteDocument(path: string, note: Note | undefined, onSaved: () => void) {
  const [doc, setDoc] = useState<OpenNote | null>(null)
  const latest = useRef(doc)
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)
  const [reloadCount, setReloadCount] = useState(0)
  const pending = useRef<Promise<boolean> | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const listedNote = useRef(note)
  listedNote.current = note

  function publish(next: OpenNote | null) {
    latest.current = next
    setDoc(next)
  }

  useEffect(() => {
    const indexed = listedNote.current
    let before = latest.current
    if (before?.note.path !== path) {
      publish(null)
      before = null
      setError('')
    }
    if (!indexed || (before && (before.text !== before.saved.content || pending.current || before.saved.version === indexed.version))) return
    const controller = new AbortController()
    api<Document>('/api/note?path=' + encodeURIComponent(path), { signal: controller.signal }).then(saved => {
      if (!controller.signal.aborted && latest.current === before) {
        publish({ note: indexed, saved, text: saved.content })
        setError('')
      }
    }).catch(e => { if (!controller.signal.aborted) setError(errorText(e)) })
    return () => controller.abort()
  }, [path, note?.version, reloadCount])

  const flush = useCallback((): Promise<boolean> => {
    clearTimeout(timer.current)
    if (pending.current) return pending.current
    const first = latest.current
    if (!first || first.text === first.saved.content) return Promise.resolve(true)
    setSaving(true)
    setError('')
    const write = async () => {
      try {
        let next = latest.current
        while (next && next.note.path === first.note.path && next.text !== next.saved.content) {
          const saved = await writeNote(next.note.path, next.text, next.saved.version)
          const current = latest.current
          if (!current || current.note.path !== next.note.path) break
          next = { ...current, saved }
          publish(next)
        }
        onSaved()
        return true
      } catch (e) {
        setError(errorText(e))
        return false
      } finally {
        pending.current = null
        setSaving(false)
      }
    }
    pending.current = write()
    return pending.current
  }, [onSaved])

  function change(text: string) {
    const current = latest.current
    if (!current || current.note.readOnly || current.note.path !== path || current.text === text) return
    publish({ ...current, text })
    clearTimeout(timer.current)
    timer.current = window.setTimeout(flush, 650)
  }

  useEffect(() => {
    const hiding = () => { if (document.hidden) void flush() }
    const unload = (event: BeforeUnloadEvent) => {
      const current = latest.current
      if (pending.current || (current && current.text !== current.saved.content)) {
        event.preventDefault()
        event.returnValue = ''
      }
    }
    document.addEventListener('visibilitychange', hiding)
    window.addEventListener('beforeunload', unload)
    return () => {
      clearTimeout(timer.current)
      document.removeEventListener('visibilitychange', hiding)
      window.removeEventListener('beforeunload', unload)
    }
  }, [flush])

  function reload() {
    if (pending.current) return
    clearTimeout(timer.current)
    publish(null)
    setError('')
    setReloadCount(n => n + 1)
  }
  const visible = doc?.note.path === path ? doc : null
  return { doc: visible, dirty: !!visible && visible.text !== visible.saved.content, saving, error, change, flush, reload }
}
