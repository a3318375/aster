import { $inputRule, $node, $remark } from '@milkdown/kit/utils'
import { InputRule } from '@milkdown/kit/prose/inputrules'
import type { MarkdownNode } from '@milkdown/kit/transformer'
import type { Handle } from 'mdast-util-to-markdown'
import wikiLinkPlugin from 'remark-wiki-link'

const wikiSyntax = $remark('yoyowikiWikiSyntax', () => function () {
  wikiLinkPlugin.call(this, { aliasDivider: '|' })
  // Keep the plugin's escaping, including for formatted links inside a table cell.
  const handlers = this.data().toMarkdownExtensions!.at(-1)!.handlers as Record<string, Handle>
  const serialize = handlers.wikiLink
  handlers.wikiLink = (node, parent, state, info) => {
    const markdown = serialize(node, parent, state, info)
    return state.stack.includes('tableCell') ? markdown.replace('|', '\\|') : markdown
  }
})

const wikiLink = $node('yoyowikiWikiLink', () => ({
  group: 'inline', inline: true, atom: true,
  attrs: { target: {}, alias: {} },
  toDOM: ({ attrs }) => ['a', { 'data-wiki': attrs.target, href: '#', title: attrs.target }, attrs.alias],
  parseDOM: [{ tag: 'a[data-wiki]', getAttrs: el => ({ target: el.dataset.wiki, alias: el.textContent }) }],
  parseMarkdown: {
    match: node => node.type === 'wikiLink',
    runner: (state, node, type) => {
      const raw = String(node.value)
      const alias = (node.data as { alias?: string } | undefined)?.alias || raw
      const target = alias === raw ? raw : raw.replace(/\\$/, '')
      return state.addNode(type, { target, alias })
    },
  },
  toMarkdown: {
    match: node => node.type.name === 'yoyowikiWikiLink',
    runner: (state, node) => state.addNode('wikiLink', undefined, node.attrs.target, { data: { alias: node.attrs.alias } }),
  },
}))

const completeLink = $inputRule(ctx => new InputRule(/(?<!\\)\[\[([^\[\]|\n]+?)(?:\\?\|([^\[\]|\n]+))?\]\]$/, (state, match, from, to) => {
  if (state.selection.$from.marks().some(mark => mark.type.spec.code)) return null
  return state.tr.replaceWith(from, to, wikiLink.type(ctx).create({ target: match[1], alias: match[2] || match[1] }))
}))

// Keep the marker in the file and the note's title and list editable in the document.
const calloutSyntax = $remark('yoyowikiCalloutSyntax', () => function () {
  const data = this.data()
  const extensions = data.toMarkdownExtensions ??= []
  extensions.push({ handlers: { yoyowikiMarker: (node: { value: string }) => node.value } } as typeof extensions[number])
  function transform(node: MarkdownNode) {
    const paragraph = node.children?.[0]
    const lead = paragraph?.children?.[0]
    if (node.type === 'blockquote' && paragraph?.type === 'paragraph' && lead?.type === 'text') {
      const text = String(lead.value)
      const marker = /^\[!(note|flow)\](?=\s|$)/i.exec(text)
      if (marker) {
        node.type = 'yoyowikiCallout'
        node.marker = marker[0]
        lead.value = text.slice(marker[0].length)
        if (!lead.value) paragraph.children!.shift()
      }
    }
    node.children?.forEach(transform)
  }
  return tree => { transform(tree as unknown as MarkdownNode) }
})

const callout = $node('yoyowikiCallout', () => ({
  group: 'block', content: 'paragraph block*', defining: true,
  attrs: { marker: { default: '[!NOTE]' } },
  toDOM: ({ attrs }) => ['aside', { 'data-callout': attrs.marker.slice(2, -1).toLowerCase(), 'data-marker': attrs.marker }, 0],
  parseDOM: [{ tag: 'aside[data-marker]', getAttrs: el => ({ marker: el.dataset.marker }) }],
  parseMarkdown: {
    match: node => node.type === 'yoyowikiCallout',
    runner: (state, node, type) => state.openNode(type, { marker: node.marker }).next(node.children!).closeNode(),
  },
  toMarkdown: {
    match: node => node.type.name === 'yoyowikiCallout',
    runner: (state, node) => {
      state.openNode('blockquote').openNode('paragraph').addNode('yoyowikiMarker', undefined, node.attrs.marker)
      const first = node.firstChild!
      if (first.textContent && !/^\s/.test(first.textContent)) state.addNode('text', undefined, ' ')
      state.next(first.content).closeNode()
      node.forEach((child, _, index) => { if (index > 0) state.next(child) })
      state.closeNode()
    },
  },
}))

export const wikiPlugins = [...wikiSyntax, wikiLink, completeLink, ...calloutSyntax, callout]
