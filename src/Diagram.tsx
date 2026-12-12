import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { ArrowRight, Circle, Diamond, Download, GitFork, Plus, Redo2, Save, Square, Trash2, Undo2 } from 'lucide-react'
import { call, type Document } from './api'

export type DiagramKind = 'flowchart' | 'mindmap'
type Shape = 'box' | 'ellipse' | 'diamond'
type Node = { id: string; label: string; shape: Shape; color: number; x: number; y: number }
type Edge = { from: string; to: string }
type Graph = { version: 1; title: string; kind: DiagramKind; nodes: Node[]; edges: Edge[] }
type History = { current: Graph; past: Graph[]; future: Graph[] }
type Point = { x: number; y: number }

const board = { width: 1600, height: 1000 }
const nodeSize = { x: 90, y: 44 }
const shapeButtons = [{ shape: 'box', text: 'Box', icon: Square }, { shape: 'ellipse', text: 'Oval', icon: Circle }, { shape: 'diamond', text: 'Decision', icon: Diamond }] as const
const colors = [
  ['Slate', '#e3eaf2', '#50647a'], ['Green', '#dbf0e3', '#43815a'], ['Blue', '#dcecff', '#4b6eac'],
  ['Yellow', '#fbefcc', '#916d24'], ['Purple', '#f0e4ff', '#815ca1'], ['Coral', '#fae4df', '#a65d53'],
] as const
const clamp = (x: number, y: number): Point => ({ x: Math.min(1500, Math.max(100, x)), y: Math.min(950, Math.max(50, y)) })

function drawText(ctx: CanvasRenderingContext2D, label: string, x: number, y: number, width: number) {
  const chars = Array.from(label.replace(/\s+/g, ' ').trim())
  const lines: string[] = []
  while (chars.length && lines.length < 3) {
    let length = 1
    while (length < chars.length && ctx.measureText(chars.slice(0, length + 1).join('')).width <= width) length++
    const space = chars.slice(0, length).lastIndexOf(' ')
    if (length < chars.length && space > 0 && lines.length < 2) length = space + 1
    let line = chars.splice(0, length).join('').trim()
    if (lines.length === 2 && chars.length) {
      while (line.length && ctx.measureText(line + '…').width > width) line = line.slice(0, -1)
      line += '…'
    }
    lines.push(line)
  }
  lines.forEach((line, i) => ctx.fillText(line, x, y + (i - (lines.length - 1) / 2) * 17))
}

function boundary(node: Node, towards: Point) {
  const dx = towards.x - node.x
  const dy = towards.y - node.y
  if (!dx && !dy) return node
  const ax = Math.abs(dx / nodeSize.x)
  const ay = Math.abs(dy / nodeSize.y)
  const factor = node.shape === 'ellipse' ? Math.hypot(ax, ay) : node.shape === 'diamond' ? ax + ay : Math.max(ax, ay)
  return { x: node.x + dx / factor, y: node.y + dy / factor }
}

function paint(ctx: CanvasRenderingContext2D, graph: Graph, selected = '', connecting = '') {
  const nodes = new Map(graph.nodes.map(node => [node.id, node]))
  ctx.lineWidth = 2
  ctx.strokeStyle = '#53667a'
  ctx.fillStyle = '#53667a'
  for (const edge of graph.edges) {
    const from = nodes.get(edge.from)
    const to = nodes.get(edge.to)
    if (!from || !to || (from.x === to.x && from.y === to.y)) continue
    const start = boundary(from, to)
    const end = boundary(to, from)
    const angle = Math.atan2(end.y - start.y, end.x - start.x)
    if ((end.x - start.x) * (to.x - from.x) + (end.y - start.y) * (to.y - from.y) <= 0) continue
    ctx.beginPath()
    ctx.moveTo(start.x, start.y)
    ctx.lineTo(end.x, end.y)
    ctx.stroke()
    if (graph.kind === 'flowchart') {
      ctx.beginPath()
      ctx.moveTo(end.x, end.y)
      ctx.lineTo(end.x - 12 * Math.cos(angle - .46), end.y - 12 * Math.sin(angle - .46))
      ctx.lineTo(end.x - 12 * Math.cos(angle + .46), end.y - 12 * Math.sin(angle + .46))
      ctx.closePath()
      ctx.fill()
    }
  }
  ctx.font = '600 14px system-ui, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  for (const node of graph.nodes) {
    const palette = colors[node.color] ?? colors[0]
    ctx.beginPath()
    if (node.shape === 'ellipse') ctx.ellipse(node.x, node.y, nodeSize.x, nodeSize.y, 0, 0, Math.PI * 2)
    else if (node.shape === 'diamond') {
      ctx.moveTo(node.x, node.y - nodeSize.y)
      ctx.lineTo(node.x + nodeSize.x, node.y)
      ctx.lineTo(node.x, node.y + nodeSize.y)
      ctx.lineTo(node.x - nodeSize.x, node.y)
      ctx.closePath()
    } else ctx.roundRect(node.x - nodeSize.x, node.y - nodeSize.y, nodeSize.x * 2, nodeSize.y * 2, 10)
    ctx.fillStyle = palette[1]
    ctx.fill()
    ctx.strokeStyle = node.id === connecting ? '#985500' : node.id === selected ? '#2364bd' : palette[2]
    ctx.lineWidth = node.id === selected || node.id === connecting ? 3 : 1.5
    ctx.stroke()
    ctx.fillStyle = '#172537'
    drawText(ctx, node.label, node.x, node.y, node.shape === 'diamond' ? 85 : 152)
  }
}

export function DiagramEditor({ path, onDirty, saveRequest, report }: {
  path: string; onDirty: (dirty: boolean) => void; saveRequest: number; report: (message: unknown) => void
}) {
  const [history, setHistory] = useState<History>()
  const [revision, setRevision] = useState('')
  const [baseline, setBaseline] = useState('')
  const [selection, setSelection] = useState('')
  const [connection, setConnection] = useState('')
  const [preview, setPreview] = useState<{ id: string; position: Point }>()
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const canvas = useRef<HTMLCanvasElement>(null)
  const viewport = useRef<HTMLDivElement>(null)
  const drag = useRef<{ id: string; origin: Point; start: Point; final: Point } | null>(null)
  const graph = history?.current
  const changed = !!graph && JSON.stringify(graph) !== baseline

  useEffect(() => {
    let cancelled = false
    call<Document>('read_diagram', { path }).then(result => {
      if (cancelled) return
      const graph = JSON.parse(result.text) as Graph
      setHistory({ current: graph, past: [], future: [] })
      setRevision(result.revision)
      setBaseline(JSON.stringify(graph))
      setSelection(graph.nodes[0]?.id ?? '')
    }).catch(error => { if (!cancelled) setError(String(error)) })
    return () => { cancelled = true }
  }, [path])

  useEffect(() => { onDirty(changed) }, [changed])
  useEffect(() => {
    const element = canvas.current
    if (!element || !graph) return
    const ctx = element.getContext('2d')
    if (!ctx) return
    ctx.clearRect(0, 0, board.width, board.height)
    const displayed = preview ? { ...graph, nodes: graph.nodes.map(node => node.id === preview.id ? { ...node, ...preview.position } : node) } : graph
    paint(ctx, displayed, selection, connection)
  }, [connection, graph, preview, selection])

  function change(next: Graph) {
    setHistory(old => old ? { current: next, past: [...old.past.slice(-29), old.current], future: [] } : old)
  }

  function undo() {
    if (!history?.past.length) return
    setHistory({ current: history.past.at(-1)!, past: history.past.slice(0, -1), future: [history.current, ...history.future] })
    setConnection('')
  }

  function redo() {
    if (!history?.future.length) return
    setHistory({ current: history.future[0], past: [...history.past, history.current], future: history.future.slice(1) })
    setConnection('')
  }

  async function save() {
    if (!graph || busy || !changed) return
    setBusy(true)
    try {
      const next = await call<string>('save_diagram', { path, diagram: graph, revision })
      setRevision(next)
      setBaseline(JSON.stringify(graph))
      report('Diagram saved')
    } catch (error) { report(error) }
    finally { setBusy(false) }
  }
  useEffect(() => { if (saveRequest) void save() }, [saveRequest])

  function addNode(shape: Shape, branch = false) {
    if (!graph || graph.nodes.length >= 300) return
    const parent = graph.nodes.find(node => node.id === selection)
    const area = viewport.current
    const visible = clamp((area?.scrollLeft ?? 0) + Math.min(400, (area?.clientWidth ?? 800) / 2),
      (area?.scrollTop ?? 0) + Math.min(240, (area?.clientHeight ?? 480) / 2))
    const candidates: Point[] = []
    for (const [x, y] of [[0, 0], [220, 0], [220, 108], [220, -108], [0, 108], [-220, 0], [-220, 108], [-220, -108], [0, -108]]) {
      candidates.push(clamp((parent?.x ?? visible.x) + x, (parent?.y ?? visible.y) + y))
    }
    for (let y = 60; y <= 950; y += 105) for (let x = 110; x <= 1500; x += 195) candidates.push({ x, y })
    const position = candidates.find(p => graph.nodes.every(n => Math.abs(n.x - p.x) >= 188 || Math.abs(n.y - p.y) >= 94)) ?? visible
    const node: Node = { id: crypto.randomUUID(), label: branch ? 'New idea' : shape === 'diamond' ? 'Decision' : 'New step', shape, color: branch ? 1 : 2, ...position }
    change({ ...graph, nodes: [...graph.nodes, node], edges: branch && parent ? [...graph.edges, { from: parent.id, to: node.id }] : graph.edges })
    setSelection(node.id)
    setConnection('')
    if (area && (node.x < area.scrollLeft + nodeSize.x || node.x > area.scrollLeft + area.clientWidth - nodeSize.x ||
      node.y < area.scrollTop + nodeSize.y || node.y > area.scrollTop + area.clientHeight - nodeSize.y)) {
      area.scrollTo({ left: node.x - area.clientWidth / 2, top: node.y - area.clientHeight / 2 })
    }
  }

  function select(id: string) {
    if (!graph) return
    if (connection && id && connection !== id) {
      if (!graph.edges.some(edge => edge.from === connection && edge.to === id)) {
        change({ ...graph, edges: [...graph.edges, { from: connection, to: id }] })
      }
      setConnection('')
    }
    setSelection(id)
  }

  function point(event: PointerEvent<HTMLCanvasElement>): Point {
    const box = event.currentTarget.getBoundingClientRect()
    return { x: (event.clientX - box.left) * board.width / box.width, y: (event.clientY - box.top) * board.height / box.height }
  }

  function pointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (!graph || busy || event.button !== 0) return
    const start = point(event)
    const node = graph.nodes.slice().reverse().find(node => Math.abs(node.x - start.x) <= nodeSize.x && Math.abs(node.y - start.y) <= nodeSize.y)
    select(node?.id ?? '')
    if (node && !connection) {
      drag.current = { id: node.id, origin: node, start, final: { x: node.x, y: node.y } }
      event.currentTarget.setPointerCapture(event.pointerId)
    }
  }

  function pointerMove(event: PointerEvent<HTMLCanvasElement>) {
    if (!drag.current) return
    const { id, origin, start } = drag.current
    const mouse = point(event)
    const position = clamp(origin.x + mouse.x - start.x, origin.y + mouse.y - start.y)
    drag.current.final = position
    setPreview({ id, position })
  }

  function pointerEnd(cancel = false) {
    const value = drag.current
    drag.current = null
    setPreview(undefined)
    if (!cancel && value && graph && (value.final.x !== value.origin.x || value.final.y !== value.origin.y)) {
      change({ ...graph, nodes: graph.nodes.map(node => node.id === value.id ? { ...node, ...value.final } : node) })
    }
  }

  function updateNode(id: string, fields: Partial<Node>) {
    if (graph) change({ ...graph, nodes: graph.nodes.map(node => node.id === id ? { ...node, ...fields } : node) })
  }

  function removeNode(id: string) {
    if (!graph) return
    change({ ...graph, nodes: graph.nodes.filter(node => node.id !== id), edges: graph.edges.filter(edge => edge.from !== id && edge.to !== id) })
    setSelection('')
    setConnection('')
  }

  async function exportImage() {
    if (!graph?.nodes.length || busy) return
    setBusy(true)
    try {
      const area = {
        left: Math.floor(Math.min(...graph.nodes.map(node => node.x)) - nodeSize.x - 22),
        top: Math.floor(Math.min(...graph.nodes.map(node => node.y)) - nodeSize.y - 22),
        right: Math.ceil(Math.max(...graph.nodes.map(node => node.x)) + nodeSize.x + 22),
        bottom: Math.ceil(Math.max(...graph.nodes.map(node => node.y)) + nodeSize.y + 22),
      }
      const output = window.document.createElement('canvas')
      output.width = (area.right - area.left) * 2
      output.height = (area.bottom - area.top) * 2
      const ctx = output.getContext('2d')
      if (!ctx) throw new Error('Canvas export is unavailable.')
      ctx.fillStyle = '#ffffff'
      ctx.fillRect(0, 0, output.width, output.height)
      ctx.scale(2, 2)
      ctx.translate(-area.left, -area.top)
      paint(ctx, graph)
      const blob = await new Promise<Blob>((resolve, reject) => output.toBlob(blob => blob ? resolve(blob) : reject(new Error('Could not encode PNG.')), 'image/png'))
      const exported = await call<string>('export_diagram', { path, bytes: Array.from(new Uint8Array(await blob.arrayBuffer())) })
      report(`PNG saved in workspace: ${exported}`)
    } catch (error) { report(error) }
    finally { setBusy(false) }
  }

  if (error) return <p className="warning" role="alert">{error}</p>
  if (!graph || !history) return <p className="empty">Opening diagram…</p>
  const node = graph.nodes.find(node => node.id === selection)
  return <div className="diagram-editor">
    <div className="toolbar">
      {shapeButtons.map(({ shape, text, icon: Icon }) => <button key={shape} disabled={busy} onClick={() => addNode(shape)}><Icon /> {text}</button>)}
      {graph.kind === 'mindmap' && <button disabled={busy || !node} onClick={() => addNode('ellipse', true)}><GitFork /> Add branch</button>}
      <button disabled={busy || !node} aria-pressed={!!connection} onClick={() => setConnection(connection ? '' : selection)}><ArrowRight /> {connection ? 'Cancel connection' : 'Connect'}</button>
      <button disabled={busy || !history.past.length} title="Undo" onClick={undo}><Undo2 /></button>
      <button disabled={busy || !history.future.length} title="Redo" onClick={redo}><Redo2 /></button>
      <button disabled={busy || !changed} onClick={() => void save()}><Save /> Save</button>
      <button disabled={busy || !graph.nodes.length} onClick={() => void exportImage()}><Download /> Export PNG</button>
    </div>
    {connection && <div className="diagram-instruction" role="status">Select the destination shape.</div>}
    <div className="diagram-layout">
      <div className="diagram-view" ref={viewport}>
        <canvas ref={canvas} width={board.width} height={board.height} aria-label="Diagram canvas"
          onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={() => pointerEnd()} onPointerCancel={() => pointerEnd(true)}
          onLostPointerCapture={() => { if (drag.current) pointerEnd(true) }} />
        {!graph.nodes.length && <div className="diagram-empty"><Plus /> Add a shape to start.</div>}
      </div>
      <aside className="diagram-inspector">
        <fieldset disabled={busy}>
          <label>Diagram title<input maxLength={120} value={graph.title} onChange={event => change({ ...graph, title: event.target.value })} /></label>
          {!!graph.nodes.length && <label>Selected shape<select value={node?.id ?? ''} onChange={event => select(event.target.value)}>
            <option value="">Choose a shape</option>{graph.nodes.map((node, i) => <option key={node.id} value={node.id}>{i + 1}. {node.label || 'Untitled shape'}</option>)}
          </select></label>}
          {node && <>
            <label>Label<textarea rows={3} maxLength={140} value={node.label} onChange={event => updateNode(node.id, { label: event.target.value })} /></label>
            <label>Fill color<select value={node.color} onChange={event => updateNode(node.id, { color: Number(event.target.value) })}>{colors.map(([name], index) => <option key={name} value={index}>{name}</option>)}</select></label>
            <div className="diagram-position">
              <label>Horizontal<input type="number" min={100} max={1500} value={Math.round(node.x)} onChange={event => { if (Number.isFinite(event.target.valueAsNumber)) updateNode(node.id, clamp(event.target.valueAsNumber, node.y)) }} /></label>
              <label>Vertical<input type="number" min={50} max={950} value={Math.round(node.y)} onChange={event => { if (Number.isFinite(event.target.valueAsNumber)) updateNode(node.id, clamp(node.x, event.target.valueAsNumber)) }} /></label>
            </div>
            {graph.edges.filter(edge => edge.from === node.id || edge.to === node.id).map(edge => {
              const other = graph.nodes.find(item => item.id === (edge.from === node.id ? edge.to : edge.from))
              return <button key={`${edge.from}:${edge.to}`} className="diagram-edge" title="Remove connection"
                onClick={() => change({ ...graph, edges: graph.edges.filter(item => item !== edge) })}><Trash2 /><span>{edge.from === node.id ? 'To' : 'From'} {other?.label || 'untitled shape'}</span></button>
            })}
            <button onClick={() => removeNode(node.id)}><Trash2 /> Delete shape</button>
          </>}
        </fieldset>
      </aside>
    </div>
  </div>
}
