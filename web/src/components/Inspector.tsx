import { lazy, Suspense } from 'react'
import { ArrowUpRight, CornerDownRight, Link2, List, Network } from 'lucide-react'
import { Button } from './ui/button'
import { Badge } from './ui/badge'
import { Card } from './ui/card'
import { Separator } from './ui/separator'
import { SidebarGroup, SidebarGroupLabel, SidebarMenu, SidebarMenuButton, SidebarMenuItem } from './ui/sidebar'
import type { Heading, Note } from '@/lib/wiki'
export const Graph = lazy(() => import('./Graph'))

type Props = { notes: Note[]; note: Note; headings: Heading[]; active: string; jump: (h: Heading) => void; navigate: (path: string) => void }
export function Inspector({ notes, note, headings, active, jump, navigate }: Props) {
  const backlinks = notes.filter(n => n.path !== note.path && n.links.some(l => l.path === note.path))
  return <aside className="inspector" aria-label="笔记上下文">
    <SidebarGroup>
      <div className="flex items-center justify-between">
        <SidebarGroupLabel className="px-0 font-semibold text-foreground"><Network/>局部星图 <span className="field-label" lang="en">Graph</span></SidebarGroupLabel>
        <Button variant="ghost" size="icon-sm" onClick={() => navigate('graph')} aria-label="打开完整星图" title="打开完整星图"><ArrowUpRight/></Button>
      </div>
      <Card className="dark mt-2 gap-0 overflow-hidden py-0 shadow-none">
        <Suspense fallback={<div className="graph-surface mini"/>}><Graph notes={notes} focus={note.path} small navigate={navigate}/></Suspense>
        <div className="flex justify-center gap-4 border-t p-2 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5"><i className="size-2 rounded-full bg-marker"/>当前笔记</span>
          <span className="inline-flex items-center gap-1.5"><i className="size-2 rounded-full bg-muted-foreground"/>关联笔记</span>
        </div>
      </Card>
    </SidebarGroup>
    <Separator/>
    <SidebarGroup><SidebarGroupLabel className="px-0 font-semibold text-foreground"><List/>本页大纲 <span className="field-label" lang="en">Outline</span></SidebarGroupLabel>
      <SidebarMenu aria-label="本页大纲" className="outline-list">{headings.map((h, index) => <SidebarMenuItem key={h.id}>
        <SidebarMenuButton isActive={h.id === active} aria-current={h.id === active ? 'location' : undefined}
          className={h.depth === 3 ? 'pl-6' : undefined} onClick={() => jump(h)} title={h.text}>
          <span aria-hidden="true" className="outline-index">{String(index + 1).padStart(2, '0')}</span><span>{h.text}</span>
        </SidebarMenuButton>
      </SidebarMenuItem>)}</SidebarMenu>
      {!headings.length && <p className="px-2 text-sm text-muted-foreground">暂无小节</p>}
    </SidebarGroup>
    <Separator/>
    <SidebarGroup><div className="flex items-center justify-between"><SidebarGroupLabel className="px-0 font-semibold text-foreground"><Link2/>反向链接 <span className="field-label" lang="en">Backlinks</span></SidebarGroupLabel><Badge variant="secondary" className="font-display tabular-nums">{backlinks.length}</Badge></div>
      <SidebarMenu>{backlinks.map(n => <SidebarMenuItem key={n.path}><SidebarMenuButton onClick={() => navigate(n.path)} title={n.path}><CornerDownRight/><span>{n.title}</span></SidebarMenuButton></SidebarMenuItem>)}</SidebarMenu>
      {!backlinks.length && <p className="px-2 text-sm text-muted-foreground">暂无反向链接</p>}
    </SidebarGroup>
  </aside>
}
