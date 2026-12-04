import { useEffect, useLayoutEffect, useRef } from 'react'
import { Compartment, EditorSelection, EditorState } from '@codemirror/state'
import { EditorView, keymap, drawSelection } from '@codemirror/view'
import { defaultKeymap, deleteCharBackward, deleteCharForward, history, historyKeymap } from '@codemirror/commands'
import { markdown } from '@codemirror/lang-markdown'
import { syntaxHighlighting } from '@codemirror/language'
import { classHighlighter } from '@lezer/highlight'

type Props = {
  dark: boolean; initial: string; offset: number; selectAll: boolean; newline: string
  onChange: (value: string) => void; onSave: () => void; onFinish: () => void
  onExpand: (position: number, key: string) => boolean
  initialDelete?: string
}

export default function Editor(props: Props) {
  const host = useRef<HTMLDivElement>(null)
  const editor = useRef<EditorView | null>(null)
  const appearance = useRef(new Compartment())
  const callbacks = useRef(props)
  callbacks.current = props
  useLayoutEffect(() => {
    const { initial, offset, selectAll, dark, newline } = callbacks.current
    const text = initial.replace(/\r\n?/g, '\n')
    const pos = initial.slice(0, offset).replace(/\r\n?/g, '\n').length
    const expand = (v: EditorView, key: string) => callbacks.current.onExpand(v.state.sliceDoc(0, v.state.selection.main.head).length, key)
    const view = new EditorView({ parent: host.current!, state: EditorState.create({
      doc: text.split('\n').join(newline),
      selection: selectAll ? EditorSelection.single(0, text.length) : EditorSelection.single(pos),
      extensions: [EditorState.lineSeparator.of(newline), markdown(), history(), drawSelection(), EditorView.lineWrapping,
        syntaxHighlighting(classHighlighter),
        EditorView.contentAttributes.of({ 'aria-label': '笔记正文', spellcheck: 'false' }),
        appearance.current.of(EditorView.darkTheme.of(dark)),
        keymap.of([
          { key: 'Mod-s', preventDefault: true, run: () => { callbacks.current.onSave(); return true } },
          { key: 'Mod-a', run: v => expand(v, 'Mod-a') },
          { key: 'Escape', run: () => { callbacks.current.onFinish(); return true } },
          ...['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Backspace', 'Delete'].map(key => ({
            key, run: (v: EditorView) => {
              const s = v.state.selection.main
              const before = ['ArrowUp', 'ArrowLeft', 'Backspace'].includes(key)
              return s.empty && s.head === (before ? 0 : v.state.doc.length) && expand(v, key)
            },
          })),
          ...defaultKeymap, ...historyKeymap]),
        EditorView.updateListener.of(update => { if (update.docChanged) callbacks.current.onChange(update.state.sliceDoc()) })],
    }) })
    editor.current = view
    if (callbacks.current.initialDelete === 'Backspace') deleteCharBackward(view)
    if (callbacks.current.initialDelete === 'Delete') deleteCharForward(view)
    view.focus()
    return () => { editor.current = null; view.destroy() }
  }, [])
  useEffect(() => {
    editor.current?.dispatch({ effects: appearance.current.reconfigure(EditorView.darkTheme.of(props.dark)) })
  }, [props.dark])
  return <div className="editor-host" ref={host}/>
}
