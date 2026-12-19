import { useEffect, useRef } from 'react'
import cytoscape, { type Core, type ElementDefinition, type StylesheetJson } from 'cytoscape'
import { Focus, Minus, Plus } from 'lucide-react'
import { Button } from './ui/button'
import { ButtonGroup } from './ui/button-group'
import { connected, type Note } from '@/lib/wiki'

export type GraphProps = { notes: Note[]; focus: string; small?: boolean; navigate: (path: string) => void }
export default function Graph({ notes, focus, small = false, navigate }: GraphProps) {
  const surface = useRef<HTMLDivElement>(null)
  const instance = useRef<Core | null>(null)
  const go = useRef(navigate)
  go.current = navigate
  useEffect(() => {
    if (!surface.current) return
    const theme = getComputedStyle(surface.current)
    const color = (token: string) => theme.getPropertyValue('--' + token).trim()
    const neighbors = connected(notes, focus)
    const visible = small ? [notes.find(n => n.path === focus), ...neighbors].filter((n): n is Note => !!n) : notes
    const ids = new Set(visible.map(n => n.path))
    const elements: ElementDefinition[] = visible.map((n) => ({
      group: 'nodes',
      data: { id: n.path, label: n.title, color: n.path === focus ? color('marker') : color('muted-foreground') },
      classes: n.path === focus ? 'current' : '',
    }))
    for (const n of visible) {
      const unique = new Set(n.links.map(l => l.path).filter((p): p is string => !!p && p !== n.path && ids.has(p)))
      for (const target of unique) elements.push({ group: 'edges', data: { source: n.path, target }, classes: n.path === focus || target === focus ? 'neighbor' : '' })
    }
    const style: StylesheetJson = [
      { selector: 'node', style: { width: small ? 6 : 13, height: small ? 6 : 13, 'background-color': 'data(color)', label: small ? '' : 'data(label)', color: color('chart-1'), 'font-family': '"Geist Variable", "Noto Sans SC Variable", sans-serif', 'font-size': small ? 12 : 14, 'text-wrap': 'ellipsis', 'text-max-width': small ? '145px' : '156px', 'text-valign': 'bottom', 'text-margin-y': 6, 'text-background-color': color('card'), 'text-background-opacity': 0.85, 'text-background-padding': '2px', 'overlay-opacity': 0 } },
      { selector: 'node.current', style: { width: small ? 12 : 22, height: small ? 12 : 22, label: 'data(label)', color: color('foreground'), 'border-width': small ? 5 : 7, 'border-color': color('marker'), 'border-opacity': 0.24, 'text-margin-y': 8, 'z-index': 2 } },
      { selector: 'edge', style: { width: small ? 0.8 : 1.2, 'curve-style': 'straight', 'line-color': color('chart-2'), opacity: 0.62 } },
      { selector: 'edge.neighbor', style: { 'line-color': color('muted-foreground'), opacity: 0.66 } },
    ]
    // A centered neighborhood stays readable at sidebar width. The full graph uses a force layout.
    function place(cy: Core) {
      const w = cy.width(), h = cy.height()
      cy.nodes().forEach((node, i) => {
        const angle = (i - 1) * Math.PI * 2 / Math.max(1, visible.length - 1) - 1.91
        const radius = 0.84 + 0.16 * Math.sin(i * 1.8)
        node.position(i === 0 ? { x: w * 0.5, y: h * 0.48 } :
          { x: w * (0.5 + 0.41 * Math.cos(angle) * radius), y: h * (0.49 + 0.39 * Math.sin(angle) * radius) })
      })
    }
    const cy = cytoscape({ container: surface.current, elements, style, pixelRatio: small ? Math.max(2, devicePixelRatio) : devicePixelRatio, layout: small ? { name: 'preset', fit: false } :
      { name: 'cose', animate: false, randomize: true, padding: 55, nodeDimensionsIncludeLabels: true, nodeRepulsion: () => 16000, idealEdgeLength: () => 90, nodeOverlap: 18 },
      minZoom: small ? 1 : 0.16, maxZoom: small ? 1 : 3, userZoomingEnabled: !small, userPanningEnabled: !small,
      autoungrabify: small, boxSelectionEnabled: false, autounselectify: true })
    instance.current = cy
    if (small) place(cy)
    cy.on('tap', 'node', e => go.current(e.target.id()))
    cy.on('mouseover', 'node', () => { if (surface.current) surface.current.style.cursor = 'pointer' })
    cy.on('mouseout', 'node', () => { if (surface.current) surface.current.style.cursor = '' })
    const resize = new ResizeObserver(() => {
      cy.resize()
      if (small) place(cy)
      else cy.fit(undefined, 55)
    })
    resize.observe(surface.current)
    let active = true
    document.fonts.ready.then(() => { if (active) cy.forceRender() })
    return () => { active = false; resize.disconnect(); cy.destroy(); instance.current = null }
  }, [notes, focus, small])
  const zoom = (factor: number) => {
    const cy = instance.current
    if (cy) cy.zoom({ level: cy.zoom() * factor, renderedPosition: { x: cy.width() / 2, y: cy.height() / 2 } })
  }
  return <div className={'dark graph-surface ' + (small ? 'mini' : 'full')}><div className="cy" ref={surface} aria-label="笔记关系图"/>
    {!small && <ButtonGroup className="absolute right-5 bottom-5 bg-card md:right-8 md:bottom-8" aria-label="图谱视图"><Button variant="outline" size="icon-sm" onClick={() => zoom(1.25)} aria-label="放大"><Plus/></Button>
      <Button variant="outline" size="icon-sm" onClick={() => zoom(0.8)} aria-label="缩小"><Minus/></Button>
      <Button variant="outline" size="icon-sm" onClick={() => instance.current?.fit(undefined, 55)} aria-label="适应窗口"><Focus/></Button></ButtonGroup>}
  </div>
}
