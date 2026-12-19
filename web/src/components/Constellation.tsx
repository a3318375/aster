import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import ForceGraph3D, { type ForceGraphMethods } from 'react-force-graph-3d'
import { CanvasTexture, EquirectangularReflectionMapping, Sprite, SpriteMaterial, SRGBColorSpace, TextureLoader, Vector3 } from 'three'
import { CSS2DObject, CSS2DRenderer } from 'three/addons/renderers/CSS2DRenderer.js'
import type { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { Focus, Minus, Plus } from 'lucide-react'
import { Button } from './ui/button'
import { ButtonGroup } from './ui/button-group'
import { noteHref } from '@/lib/wiki'
import type { GraphProps } from './Graph'

const skyURL = new URL('../assets/milky-way.webp', import.meta.url).href

type Props = GraphProps & { onContextLost: () => void }
type Star = { id: string; title: string; label?: HTMLAnchorElement }
type Size = { width: number; height: number }

function glowTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 128
  const ctx = canvas.getContext('2d')!
  const glow = ctx.createRadialGradient(64, 64, 0, 64, 64, 64)
  for (const [radius, alpha] of [[0, 1], [.17, 1], [.22, .92], [.30, .38], [.49, .12], [.72, .045], [1, 0]]) {
    glow.addColorStop(radius, 'rgba(255,255,255,' + alpha + ')')
  }
  ctx.fillStyle = glow
  ctx.fillRect(0, 0, 128, 128)
  return new CanvasTexture(canvas)
}

function Scene({ notes, focus, navigate, onContextLost, width, height }: Props & Size) {
  const graph = useRef<ForceGraphMethods<Star>>(undefined)
  const routes = useRef({ navigate, onContextLost })
  routes.current = { navigate, onContextLost }
  const data = useMemo(() => {
    const ids = new Set(notes.map(note => note.path))
    const links = notes.flatMap(note => Array.from(new Set(note.links.map(link => link.path)
      .filter((id): id is string => !!id && id !== note.path && ids.has(id))), target => ({ source: note.path, target })))
    return { nodes: notes.map(note => ({ id: note.path, title: note.title })), links }
  }, [notes])
  const labels = useMemo(() => [new CSS2DRenderer()], [])
  const glow = useMemo(glowTexture, [])
  useEffect(() => () => glow.dispose(), [glow])
  useEffect(() => {
    const scene = graph.current!.scene()
    let mounted = true
    const sky = new TextureLoader().load(skyURL, texture => {
      if (!mounted) return
      texture.mapping = EquirectangularReflectionMapping
      texture.colorSpace = SRGBColorSpace
      scene.backgroundRotation.set(0, Math.PI / 2, .42, 'ZXY')
      scene.backgroundIntensity = .60
      scene.background = texture
    })
    return () => {
      mounted = false
      scene.background = null
      sky.dispose()
    }
  }, [])
  useEffect(() => {
    const canvas = graph.current!.renderer().domElement
    const lost = () => routes.current.onContextLost()
    canvas.addEventListener('webglcontextlost', lost)
    return () => canvas.removeEventListener('webglcontextlost', lost)
  }, [])
  const [marker] = useState(() => getComputedStyle(document.documentElement).getPropertyValue('--marker').trim())
  const nodeObject = useCallback((node: Star) => {
    const current = node.id === focus
    const color = current ? marker : '#d4e7ff'
    const star = new Sprite(new SpriteMaterial({ map: glow, color, transparent: true, depthWrite: false }))
    star.scale.setScalar(current ? 13 : 8)
    node.label = undefined
    if (current || notes.length <= 36) {
      const anchor = document.createElement('a')
      node.label = anchor
      anchor.className = current ? 'star-label current' : 'star-label'
      anchor.href = noteHref(node.id)
      anchor.title = node.title
      anchor.textContent = node.title
      anchor.onclick = event => {
        if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
        event.preventDefault()
        routes.current.navigate(node.id)
      }
      const label = new CSS2DObject(anchor)
      label.center.set(.5, 0)
      label.add(star)
      return label
    }
    return star
  }, [focus, notes.length, glow, marker])
  // Recheck projected titles after camera movement, keeping the current note first.
  useEffect(() => {
    if (notes.length > 36) return
    const controls = graph.current!.controls() as OrbitControls
    const layer = labels[0].domElement
    let pending = 0
    function arrange() {
      pending = 0
      const entries = Array.from(layer.querySelectorAll<HTMLElement>('.star-label'), el =>
        ({ el, rect: el.getBoundingClientRect(), current: el.classList.contains('current') }))
      const used: DOMRect[] = []
      for (const {el, rect} of entries.sort((a, b) => Number(b.current) - Number(a.current))) {
        if (!rect.width) continue
        const overlaps = used.some(other => rect.right + 6 > other.left && rect.left < other.right + 6 &&
          rect.bottom + 4 > other.top && rect.top < other.bottom + 4)
        el.style.visibility = overlaps ? 'hidden' : ''
        if (!overlaps) used.push(rect)
      }
    }
    function queue() { if (!pending) pending = requestAnimationFrame(arrange) }
    const observer = new ResizeObserver(queue)
    observer.observe(layer)
    controls.addEventListener('change', queue)
    return () => {
      controls.removeEventListener('change', queue)
      observer.disconnect()
      cancelAnimationFrame(pending)
    }
  }, [labels, notes, focus])
  const fit = useCallback(() => {
    const g = graph.current
    if (!g) return
    if (data.nodes.length === 1) g.cameraPosition({ x: 0, y: 0, z: 90 }, { x: 0, y: 0, z: 0 })
    else g.zoomToFit(0, Math.min(90, height * .18))
  }, [data, height])
  const settled = useRef<typeof data | null>(null)
  const frame = useRef(0)
  // Wait until the force layout has copied its positions into the scene.
  const fitAfterLayout = useCallback(() => {
    if (settled.current === data) return
    cancelAnimationFrame(frame.current)
    frame.current = requestAnimationFrame(() => {
      settled.current = data
      fit()
    })
  }, [data, fit])
  useEffect(() => {
    // The renderer updates its camera aspect after React passes the new size.
    const observer = new ResizeObserver(() => {
      if (settled.current === data) fit()
    })
    observer.observe(labels[0].domElement)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame.current)
    }
  }, [data, fit, labels])
  function zoom(factor: number) {
    const g = graph.current!
    const target = (g.controls() as OrbitControls).target
    const pos = new Vector3().copy(g.camera().position).sub(target).multiplyScalar(factor).add(target)
    g.cameraPosition(pos, target)
  }
  return <>
    <ForceGraph3D<Star> ref={graph} graphData={data} width={width} height={height} controlType="orbit"
      extraRenderers={labels} backgroundColor="rgba(0,0,0,0)" showNavInfo={false}
      warmupTicks={72} cooldownTicks={1} onEngineStop={fitAfterLayout} enableNodeDrag={false}
      nodeThreeObject={nodeObject} nodeLabel={node => {
        if (node.label && node.label.style.visibility !== 'hidden') return ''
        const span = document.createElement('span')
        span.textContent = node.title
        return span.outerHTML
      }}
      linkColor="#bfcee1" linkOpacity={.48}
      onNodeClick={node => routes.current.navigate(node.id)}/>
    <ButtonGroup className="absolute right-5 bottom-5 z-10 bg-card md:right-8 md:bottom-8" aria-label="星图视图">
      <Button variant="outline" size="icon-sm" aria-label="放大" title="放大" onClick={() => zoom(.8)}><Plus/></Button>
      <Button variant="outline" size="icon-sm" aria-label="缩小" title="缩小" onClick={() => zoom(1.25)}><Minus/></Button>
      <Button variant="outline" size="icon-sm" aria-label="适应窗口" title="适应窗口" onClick={fit}><Focus/></Button>
    </ButtonGroup>
  </>
}

export default function Constellation(props: Props) {
  const surface = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<Size>({ width: 0, height: 0 })
  useLayoutEffect(() => {
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect
      setSize({ width: Math.floor(width), height: Math.floor(height) })
    })
    observer.observe(surface.current!)
    return () => observer.disconnect()
  }, [])
  return <div className="dark graph-surface full constellation" aria-label="三维知识星图" ref={surface}>
    {size.width > 0 && size.height > 0 && <Scene {...props} {...size}/>}
  </div>
}
