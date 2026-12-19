import { unified } from 'unified'
import remarkParse from 'remark-parse'
import remarkGfm from 'remark-gfm'
import { visit } from 'unist-util-visit'
import type { Node as ProseNode } from '@milkdown/kit/prose/model'
import type { Serializer } from '@milkdown/kit/transformer'

const markdown = unified().use(remarkParse).use(remarkGfm)

// Untouched blocks keep their original Markdown, including CRLF, list markers and callout spacing.
export function markdownWriter(source: string, initial: ProseNode, serialize: Serializer) {
  const tree = markdown.parse(source)
  let supported = true
  visit(tree, node => {
    if (node.type === 'html' && node.value.trim() === '<br />') return
    if (['definition', 'linkReference', 'imageReference', 'footnoteDefinition', 'footnoteReference', 'html'].includes(node.type)) supported = false
  })
  if (!supported || (tree.children.length && tree.children.length !== initial.childCount)) return null
  const originals = new WeakMap<ProseNode, string>()
  const gaps = tree.children.map((part, i) => {
    const from = part.position!.start.offset!
    const to = part.position!.end.offset!
    originals.set(initial.child(i), source.slice(from, to))
    return source.slice(i ? tree.children[i - 1].position!.end.offset! : 0, from)
  })
  const ending = tree.children.length ? source.slice(tree.children.at(-1)!.position!.end.offset!) : ''
  const eol = source.includes('\r\n') ? '\r\n' : '\n'
  return (doc: ProseNode) => {
    if (initial.eq(doc)) return source
    const parts: string[] = []
    doc.forEach((node, _, i) => {
      // Keep gaps by position when the block count is stable, including on an ordinary text edit.
      const gap = doc.childCount === initial.childCount ? gaps[i] : undefined
      parts.push(gap ?? (i ? eol + eol : gaps[0] || ''))
      let text = originals.get(node)
      if (text === undefined) {
        text = serialize(doc.type.create(null, node)).replace(/\n$/, '')
        if (node.type.name === 'yoyowikiCallout') {
          text = text.replace(/^(> \[!flow\][^\n]*)\n>\n(?=> \d+\. )/i, '$1\n')
        }
        text = text.replace(/\n/g, eol)
        originals.set(node, text)
      }
      parts.push(text)
    })
    return parts.join('') + ending
  }
}
