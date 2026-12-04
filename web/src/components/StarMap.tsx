import { Component, lazy, type ReactNode } from 'react'
import type { GraphProps } from './Graph'

const Graph = lazy(() => import('./Graph'))
const Constellation = lazy(() => import('./Constellation'))

// The rest of the workspace and the note links stay usable without WebGL.
export default class StarMap extends Component<GraphProps, { flat: boolean }> {
  state = { flat: false }
  static getDerivedStateFromError() { return { flat: true } }

  render(): ReactNode {
    if (!this.props.notes.length) return <p className="state">暂无可绘制的笔记</p>
    if (this.state.flat) return <>
      <p role="status" className="text-sm text-muted-foreground">当前浏览器使用二维星图</p>
      <Graph {...this.props}/>
    </>
    return <Constellation {...this.props} onContextLost={() => this.setState({ flat: true })}/>
  }
}
