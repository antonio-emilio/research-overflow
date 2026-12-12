import { useRef, useState, useEffect, useId, type PointerEvent } from 'react'
import { day, iso, shift, point, schedule, type Item, type Snapshot } from './model'
import { localDay } from '../api'
export const scales = { Days: 50, Weeks: 15, Months: 4, Quarters: 1.6, Semesters: 0.92, Years: 0.5, Fit: 0 }
export function Timeline({
  items,
  base = [],
  selected,
  select,
  change,
  create,
  snapshots = [],
  openSnapshot,
  critical = false,
  scale = 'Fit',
  jump,
  connect,
}: {
  items: Item[]
  base?: Item[]
  selected: string[]
  select: (id: string, multi: boolean) => void
  change?: (rows: Item[]) => void
  create?: (date: string, parent: string) => void
  snapshots?: Snapshot[]
  openSnapshot?: (s: Snapshot) => void
  critical?: boolean
  scale?: keyof typeof scales
  jump?: { date: string }
  connect?: (id: string) => void
}) {
  const [collapsed, fold] = useState<string[]>([])
  const [size, resize] = useState({ w: 900, h: 600 })
  const [scroll, move] = useState({ x: 0, y: 0 })
  const ref = useRef<HTMLDivElement>(null)
  const [drag, setDrag] = useState<{ id: string; x: number; n: number; mode: string }>()
  const moved = useRef(false)
  const marker = useId().replace(/:/g, '')
  useEffect(() => {
    const obs = new ResizeObserver(([entry]) =>
      resize({ w: entry.contentRect.width, h: entry.contentRect.height }),
    )
    obs.observe(ref.current!)
    return () => obs.disconnect()
  }, [])
  const rows: { item: Item; level: number }[] = []
  const children = new Map<string, Item[]>()
  for (const i of items) {
    if (!children.has(i.parent)) children.set(i.parent, [])
    children.get(i.parent)!.push(i)
  }
  function walk(parent: string, level: number) {
    for (const i of children.get(parent) || []) {
      rows.push({ item: i, level })
      if (!collapsed.includes(i.id)) walk(i.id, level + 1)
    }
  }
  walk('', 0)
  const today = day(localDay())
  const dates = [...items, ...base].flatMap((i) =>
    [i.start, i.end, i.actualStart, i.actualEnd].filter(Boolean).map(day),
  )
  const first = Math.min(...dates, today, ...(jump ? [day(jump.date)] : [])) - 5
  const last = Math.max(...dates, today + 7, ...(jump ? [day(jump.date)] : [])) + 6
  const w = 220,
    h = 40
  const px = scales[scale] || Math.max(0.05, (size.w - w - 16) / (last - first))
  const x = (d: string) => (day(d) - first) * px
  const width = Math.max(size.w - w, (last - first) * px)
  useEffect(() => {
    if (jump && ref.current) ref.current.scrollLeft = Math.max(0, x(jump.date) - (size.w - w) / 3)
  }, [jump, scale])
  const top = Math.max(0, Math.floor(scroll.y / h) - 3),
    bottom = top + Math.ceil(size.h / h) + 8
  const positions = new Map(rows.map(({ item }, i) => [item.id, i]))
  const old = new Map(base.map((i) => [i.id, i]))
  const criticalIds = critical ? schedule(items).critical : new Set()
  const ticks = []
  const step = Math.max(1, Math.ceil(90 / px))
  for (
    let d = first + Math.max(0, Math.floor(scroll.x / px / step) - 1) * step;
    d < Math.min(last, first + (scroll.x + size.w) / px + step);
    d += step
  ) {
    const date = iso(d)
    ticks.push(
      <span key={d} style={{ left: (d - first) * px, height: (rows.length + 1) * h }}>
        {scale === 'Years' ? date.slice(0, 7) : date}
      </span>,
    )
  }
  function begin(e: PointerEvent, id: string, mode: string) {
    if (id.includes('::') || !change || connect || e.ctrlKey || e.metaKey) return
    e.stopPropagation()
    e.currentTarget.setPointerCapture(e.pointerId)
    setDrag({ id, x: e.clientX, n: 0, mode })
  }
  function proposed(i: Item) {
    return drag &&
      (i.id === drag.id || (drag.mode === 'move' && selected.includes(drag.id) && selected.includes(i.id)))
      ? shift(i, drag.n, drag.mode)
      : i
  }
  return (
    <div
      ref={ref}
      className="timeline"
      onScroll={(e) => move({ x: e.currentTarget.scrollLeft, y: e.currentTarget.scrollTop })}
      onPointerDownCapture={() => {
        moved.current = false
      }}
      onClickCapture={(event) => {
        // A pointer release after moving a bar also sends a click in WebKit.
        // Selecting the row here would close the proposed schedule review.
        if (moved.current && event.detail) {
          moved.current = false
          event.stopPropagation()
        }
      }}
      onPointerMove={(e) => {
        if (drag) setDrag({ ...drag, n: Math.round((e.clientX - drag.x) / px) })
      }}
      onPointerCancel={() => setDrag(undefined)}
      onPointerUp={() => {
        if (drag?.n && change) {
          moved.current = true
          change(items.map(proposed))
        }
        setDrag(undefined)
      }}
    >
      <div style={{ width: w + width, height: h * (rows.length + 1), position: 'relative' }}>
        <div className="time-header">
          <strong>Plan · {rows.length}</strong>
          <div style={{ left: w }}>{ticks}</div>
        </div>
        <div className="today-line" style={{ left: w + (today - first) * px }} />
        <svg
          className="time-lines"
          width={width}
          height={rows.length * h}
          style={{ left: w, top: h, width, height: rows.length * h }}
        >
          <defs>
            <marker id={marker} markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto">
              <path fill="currentColor" d="M0 0L6 3L0 6Z" />
            </marker>
          </defs>
          {rows.map(({ item: b }, j) =>
            b.deps.map((d) => {
              const i = positions.get(d.target)
              if (i === undefined || Math.max(i, j) < top || Math.min(i, j) > bottom) return null
              const a = rows[i].item
              const from = x(d.type[0] === 'F' ? a.end : a.start) + (d.type[0] === 'F' && !point(a) ? px : 0)
              const to = x(d.type[1] === 'F' ? b.end : b.start) + (d.type[1] === 'F' && !point(b) ? px : 0)
              return (
                <path
                  key={b.id + d.target}
                  d={`M${from} ${i * h + 19}h8 V${j * h + 5} H${to} v7`}
                  fill="none"
                  stroke={
                    selected.includes(b.id) || selected.includes(a.id) ? 'var(--accent)' : 'currentColor'
                  }
                  strokeDasharray={d.soft ? '4 3' : undefined}
                  markerEnd={'url(#' + marker + ')'}
                />
              )
            }),
          )}
        </svg>
        {rows.slice(top, bottom).map(({ item, level }, index) => {
          const i = proposed(item),
            baseline = old.get(i.id)
          const bar = (start: string, end: string) => ({
            left: w + x(start),
            width: Math.max(8, x(end) - x(start) + px),
          })
          return (
            <div
              className={'time-row ' + (selected.includes(i.id) ? 'chosen' : '')}
              key={i.id}
              style={{ top: (index + top + 1) * h }}
              onDoubleClick={(e) => {
                if (e.target === e.currentTarget)
                  create?.(iso(first + Math.floor((e.nativeEvent.offsetX - w) / px)), i.parent)
              }}
            >
              <div className="time-name" style={{ paddingLeft: Math.min(80, level * 14) }}>
                {children.has(i.id) && (
                  <button
                    onClick={() =>
                      fold(
                        collapsed.includes(i.id) ? collapsed.filter((v) => v !== i.id) : [...collapsed, i.id],
                      )
                    }
                  >
                    {collapsed.includes(i.id) ? '▸' : '▾'}
                  </button>
                )}
                <button
                  title={i.title}
                  onClick={(e) => (connect ? connect(i.id) : select(i.id, e.ctrlKey || e.metaKey))}
                >
                  {i.title}
                  <small>
                    {i.type} · {i.progress}%
                  </small>
                </button>
              </div>
              {baseline && <div className="time-base" style={bar(baseline.start, baseline.end)} />}
              {i.actualStart && (
                <div className="time-actual" style={bar(i.actualStart, i.actualEnd || localDay())} />
              )}
              <button
                className={
                  'time-bar ' + (point(i) ? 'diamond ' : '') + (criticalIds.has(i.id) ? 'critical' : '')
                }
                style={{ ...bar(i.start, i.end), background: i.color }}
                title={i.title + ' · ' + i.start + ' → ' + i.end + ' · ' + i.status}
                onPointerDown={(e) => begin(e, i.id, 'move')}
                onClick={(e) => (connect ? connect(i.id) : select(i.id, e.ctrlKey || e.metaKey))}
              >
                <i style={{ width: i.progress + '%' }} />
                {change && !point(i) && (
                  <>
                    <b onPointerDown={(e) => begin(e, i.id, 'start')} />
                    <b onPointerDown={(e) => begin(e, i.id, 'end')} />
                  </>
                )}
              </button>
              {drag?.id === i.id && (
                <strong className="time-preview" style={{ left: w + x(i.start) }}>
                  {i.start} → {i.end}
                </strong>
              )}
              {snapshots
                .filter((s) => s.links.includes(i.id))
                .map((s, k) => (
                  <button
                    className="time-snap"
                    key={s.id}
                    title={s.title + ' · ' + s.created}
                    style={{ left: w + x(i.end) + px + 10 + 24 * k }}
                    onClick={() => openSnapshot?.(s)}
                  >
                    ◉
                  </button>
                ))}
            </div>
          )
        })}
      </div>
    </div>
  )
}
