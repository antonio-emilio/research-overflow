import cytoscape, { type Core } from 'cytoscape'
import { useEffect, useRef, useState, type MutableRefObject } from 'react'
import type { Entity, Edge, Options, Store } from './model'
import { palette } from './view'
const shapes = ['ellipse', 'round-rectangle', 'diamond', 'hexagon', 'triangle', 'pentagon', 'star']
export function Canvas(props: {
  api: MutableRefObject<Core | undefined>
  nodes: Entity[]
  edges: Edge[]
  options: Options
  store: Store
  selected: string
  path: string[]
  select: (id: string) => void
  edge: (edge: Edge) => void
  open: (id: string) => void
  epoch: number
  paused: boolean
}) {
  const box = useRef<HTMLDivElement>(null)
  const live = useRef(props)
  live.current = props
  const [tip, tooltip] = useState('')
  const { api, nodes, edges, options: o, store, selected, path, epoch, paused } = props
  useEffect(() => {
    const cy = cytoscape({
      container: box.current!,
      minZoom: 0.015,
      maxZoom: 6,
      hideEdgesOnViewport: true,
      style: [
        {
          selector: 'node',
          style: {
            'background-color': 'data(color)',
            shape: (n) => n.data('shape'),
            label: 'data(title)',
            width: 'data(size)',
            height: 'data(size)',
            'text-valign': 'bottom',
            'text-margin-y': 5,
            'font-size': 12,
            'min-zoomed-font-size': 8,
            'text-max-width': '150px',
            'text-wrap': 'ellipsis',
            color: 'data(ink)',
          },
        },
        {
          selector: 'edge',
          style: {
            width: 'data(width)',
            'curve-style': 'bezier',
            'line-color': 'data(color)',
            'target-arrow-color': 'data(color)',
            'target-arrow-shape': (e) => e.data('arrow'),
            'line-style': (e) => e.data('line'),
            label: 'data(label)',
            'font-size': 10,
            'text-rotation': 'autorotate',
            color: 'data(ink)',
            'min-zoomed-font-size': 8,
          },
        },
        { selector: '.dim', style: { opacity: 0.19 } },
        { selector: 'node.focus', style: { 'border-width': 4, 'border-color': 'data(ink)' } },
        {
          selector: 'edge.focus',
          style: { width: 4, 'line-color': '#e3a533', 'target-arrow-color': '#e3a533' },
        },
        {
          selector: 'node:locked',
          style: { 'border-width': 3, 'border-style': 'double', 'border-color': 'data(ink)' },
        },
      ],
    })
    api.current = cy
    cy.on('tap', 'node', (e) => live.current.select(e.target.id()))
    cy.on('dbltap', 'node', (e) => live.current.open(e.target.id()))
    cy.on('tap', 'edge', (e) => live.current.edge(e.target.data('record')))
    cy.on('mouseover', 'node', (e) => tooltip(e.target.data('hint')))
    cy.on('mouseout', 'node', () => tooltip(''))
    const resize = new ResizeObserver(() => cy.resize())
    resize.observe(box.current!)
    const theme = new MutationObserver(() => cy.elements().data('ink', getComputedStyle(box.current!).color))
    theme.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] })
    return () => {
      resize.disconnect()
      theme.disconnect()
      cy.destroy()
      api.current = undefined
    }
  }, [])
  const layoutKey = JSON.stringify([
    o.center,
    o.depth,
    o.layout,
    o.repulsion,
    o.strength,
    o.gravity,
    o.distance,
    o.collision,
    epoch,
  ])
  const previous = useRef('')
  const fixed = useRef(new Map<string, { x: number; y: number }>())
  useEffect(() => {
    const cy = api.current!
    const ink = getComputedStyle(box.current!).color
    const ids = new Set([...nodes.map((n) => n.id), ...edges.map((e) => 'edge:' + e.id)])
    let changed = false
    cy.batch(() => {
      cy.elements().forEach((el) => {
        if (!ids.has(el.id())) {
          if (el.isNode()) {
            if (el.locked()) fixed.current.set(el.id(), { ...el.position() })
            else fixed.current.delete(el.id())
          }
          el.remove()
          changed = true
        }
      })
      const degree = new Map<string, number>()
      for (const e of edges) for (const id of [e.source, e.target]) degree.set(id, (degree.get(id) || 0) + 1)
      nodes.forEach((n, i) => {
        const marker =
          Math.abs([...n.type].reduce((a, c) => (a * 31 + c.charCodeAt(0)) | 0, 0)) % shapes.length
        const size =
          o.size === 'Connections'
            ? 18 + Math.min(44, Math.sqrt(degree.get(n.id) || 0) * 6)
            : o.size === 'Type'
              ? 20 + marker * 3
              : o.size === 'Fixed'
                ? 26
                : 18 + Math.min(48, Math.max(0, Number(n.meta[o.size.toLowerCase()]) || 0) * 4)
        const data = {
          id: n.id,
          title: n.title,
          ink,
          size,
          shape: shapes[marker],
          color: n.meta.color || store.colors[n.type] || palette[n.type] || '#869baa',
          hint: [n.type, n.title, n.meta.status, n.path].filter(Boolean).join(' · '),
        }
        if (cy.hasElementWithId(n.id)) cy.getElementById(n.id).data(data)
        else {
          changed = true
          const radius = Math.sqrt(i) * 48
          const location = fixed.current.get(n.id)
          cy.add({
            data,
            locked: !!location,
            position: location || { x: radius * Math.cos(i * 2.4), y: radius * Math.sin(i * 2.4) },
          })
        }
      })
      for (const e of edges) {
        const style = store.styles[e.type]
        const data = {
          id: 'edge:' + e.id,
          source: e.source,
          target: e.target,
          record: e,
          ink,
          width: o.width,
          color:
            style?.color ||
            (e.type === 'supports' ? '#28aa79' : e.type === 'contradicts' ? '#dc5661' : '#82929d'),
          line: e.origin === 'suggestion' ? 'dashed' : style?.line || 'solid',
          arrow: e.undirected || style?.undirected ? 'none' : 'triangle',
          label: o.labels ? e.label || style?.label || e.type : '',
        }
        const old = cy.getElementById(data.id)
        if (old.length && (old.data('source') !== e.source || old.data('target') !== e.target)) old.remove()
        if (cy.hasElementWithId(data.id)) cy.getElementById(data.id).data(data)
        else {
          cy.add({ data })
          changed = true
        }
      }
    })
    const fit = previous.current !== layoutKey
    if (!nodes.length || paused || (!fit && !changed)) return
    previous.current = layoutKey
    if (o.layout === 'Force') {
      const worker = new Worker(new URL('./force.worker.ts', import.meta.url), { type: 'module' })
      const points = cy.nodes().map((n) => ({
        id: n.id(),
        ...n.position(),
        ...(n.locked() ? { fx: n.position('x'), fy: n.position('y') } : {}),
      }))
      worker.onmessage = ({ data }) => {
        cy.batch(() => {
          for (const p of data) {
            const n = cy.getElementById(p.id)
            if (!n.locked() && !n.grabbed()) n.position({ x: p.x, y: p.y })
          }
        })
        if (fit) cy.fit(undefined, 45)
        worker.terminate()
      }
      worker.postMessage({
        nodes: points,
        links: edges.map(({ source, target }) => ({ source, target })),
        options: o,
      })
      if (fit) cy.fit(undefined, 45)
      return () => worker.terminate()
    }
    const order = new Map(nodes.map((n) => [n.id, n]))
    const key = (id: string) => {
      const n = order.get(id)!
      return o.layout === 'Type'
        ? n.type
        : o.layout === 'Project'
          ? n.meta.project || ''
          : n.meta.created || n.meta.year || ''
    }
    cy.layout({
      name:
        o.layout === 'Circle'
          ? 'circle'
          : o.layout === 'Hierarchy'
            ? 'breadthfirst'
            : o.layout === 'Radial'
              ? 'concentric'
              : 'grid',
      fit,
      padding: 40,
      sort: (a, b) => key(a.id()).localeCompare(key(b.id())),
    }).run()
  }, [nodes, edges, layoutKey, store, paused])
  useEffect(() => {
    const cy = api.current!
    cy.batch(() => {
      cy.elements().removeClass('dim focus')
      const item = cy.getElementById(selected)
      if (item.length || path.length) {
        cy.elements().addClass('dim')
        if (item.length) {
          item.closedNeighborhood().removeClass('dim')
          item.addClass('focus')
        }
        for (const id of path) {
          const e = cy.getElementById('edge:' + id)
          e.removeClass('dim').addClass('focus')
          e.connectedNodes().removeClass('dim')
        }
      }
    })
  }, [selected, path, nodes, edges])
  return (
    <div className="kg-surface">
      <div ref={box} className="kg-canvas" />
      {tip && <div className="kg-tip">{tip}</div>}
      {!nodes.length && <p className="kg-tip">No visible entities. Check filters or add a concept.</p>}
    </div>
  )
}
