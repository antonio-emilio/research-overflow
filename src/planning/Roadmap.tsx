import { DependencyGraph } from './DependencyGraph'
import { useState, useEffect, useMemo, type FormEvent } from 'react'
import { call, localDay, type Document } from '../api'
import { Calendar, type CalendarEvent } from '../Calendar'
import { type Index } from '../graph/model'
import { Timeline, scales } from './Timeline'
import {
  changes,
  day,
  item,
  kinds,
  point,
  progress,
  schedule,
  statuses,
  template,
  templates,
  validate,
  type Plan,
  type Item,
  type Dependency,
  type Snapshot,
} from './model'
import { csv, historyCall, exportText, type Request, type Review } from './io'
import './planning.css'
type Props = {
  markDirty: (v: boolean) => void
  generation: number
  paths: string[]
  index?: Index
  events: CalendarEvent[]
  request: Request
  open: (id: string) => void
  snapshot: (req: Request) => void
  report: (e: unknown) => void
  createTask: (date: string, kind?: 'task' | 'meeting' | 'deadline') => void
  graph: (id: string) => void
}
const modes = [
  'Gantt',
  'Milestones',
  'Objectives',
  'Quarterly',
  'Academic year',
  'Calendar',
  'Dependencies',
  'Critical path',
  'Deadlines',
  'Report',
]
export default function Roadmap({
  markDirty,
  generation,
  paths,
  index,
  events,
  request,
  open,
  snapshot,
  report,
  createTask,
  graph,
}: Props) {
  const [catalog, list] = useState<{ plan: Plan; revision: string }[]>([])
  const [id, choose] = useState('')
  const [selected, select] = useState<string[]>([])
  const [draft, edit] = useState<Item>()
  const [baseId, baseline] = useState('')
  const [undo, past] = useState<Plan[]>([]),
    [redo, future] = useState<Plan[]>([])
  const [mode, view] = useState('Gantt')
  const [scale, zoom] = useState<keyof typeof scales>('Fit')
  const [jump, go] = useState<{ date: string }>()
  const [newPlan, creating] = useState(false)
  const [saving, busy] = useState(false)
  const [reload, refresh] = useState(0)
  const [full, expand] = useState(false)
  const [pending, setPending] = useState<Plan>()
  const [linking, connect] = useState(false)
  const [snaps, markers] = useState<Snapshot[]>([])
  const [showSnaps, show] = useState(true)
  const [query, search] = useState('')
  const [dayPicked, pick] = useState(localDay)
  const [baselineForm, setBaselineForm] = useState(false)
  const [dirty, modified] = useState(false)
  const [conflict, warn] = useState(false)
  const [review, setReview] = useState<Review>()
  const [filter, scope] = useState('')
  const [trusted, trust] = useState(false)
  const docs = paths.filter((p) => /^roadmaps\/[^/]+\/(plan|baselines\/[^/]+)\.json$/.test(p)).join('\n')
  const plans = catalog.filter((c) => !c.plan.baseline)
  const current = plans.find((c) => c.plan.id === id) || plans[0]
  const plan = current?.plan
  const base = catalog.find((c) => c.plan.id === plan?.id && c.plan.baseline?.id === baseId)?.plan
  const all = useMemo(() => [...(index?.nodes.values() || [])], [index])
  const tasks = new Map(
    all.filter((n) => ['task', 'deadline'].includes(n.type)).map((n) => [n.id, n.meta.status]),
  )
  const title = (id: string) =>
    index?.nodes.get(id)?.title || plan?.items.find((i) => i.id === id)?.title || id
  const related = !request.id ? undefined : all.find((n) => n.id === request.id || n.path === request.id)
  const visible = plan?.items || []
  const values = progress(visible, tasks)
  const rows = visible.map((i) => ({ ...i, progress: values.get(i.id) ?? 0 }))
  const conflicts = schedule(visible).conflicts
  const selectedRow = visible.find((i) => i.id === selected[0])
  useEffect(() => markDirty(dirty), [dirty, markDirty])
  function discard() {
    return !saving && (!dirty || confirm('Discard unsaved item changes?'))
  }
  function reset() {
    past([])
    future([])
    select([])
    edit(undefined)
    baseline('')
    modified(false)
    warn(false)
    connect(false)
    scope('')
  }
  useEffect(() => {
    let stop = false
    Promise.all(
      (docs ? docs.split('\n') : []).map(async (path) => {
        const doc = await call<Document>('read_file', { path })
        const plan: Plan = JSON.parse(doc.text)
        validate(plan)
        if (path.split('/')[1] !== plan.id) throw Error('Roadmap ID mismatch · ' + path)
        return { plan, revision: doc.revision }
      }),
    )
      .then((next) => {
        if (stop) return
        const rev = next.find((c) => c.plan.id === plan?.id && !c.plan.baseline)?.revision
        if (current && rev !== current.revision) {
          past([])
          future([])
          if (dirty) warn(true)
          else edit(next.find((c) => c.revision === rev)?.plan.items.find((i) => i.id === selected[0]))
        }
        list(next)
      })
      .catch(report)
    return () => {
      stop = true
    }
  }, [docs, generation, reload])
  useEffect(() => {
    if (!trusted) return
    void historyCall<Snapshot[]>('catalog').then(markers).catch(report)
    void historyCall<Review>('review').then(setReview).catch(report)
  }, [trusted, generation, reload])
  useEffect(() => {
    if (!request.id || !plan) return
    const key = related?.id || request.id
    const found = plans.find((c) => c.plan.items.some((i) => i.id === key || i.links.includes(key)))
    if (found && discard()) {
      reset()
      choose(found.plan.id)
      const entry = found.plan.items.find((i) => i.id === key || i.links.includes(key))!
      select([entry.id])
      edit(entry)
      go({ date: entry.start })
    }
  }, [request, related?.id, !!plan])
  function entry(row?: Item, saved = false) {
    if (!saved && !discard()) return false
    setPending(undefined)
    edit(row)
    select(row ? [row.id] : [])
    modified(false)
    warn(false)
    connect(false)
    search('')
    return true
  }
  function add(date = localDay(), parent = '') {
    const row = item(date)
    row.parent = parent
    if (related) row.links = [related.id]
    if (entry(row)) modified(true)
  }
  async function write(next: Plan, action = 'edit') {
    if (saving || conflict) return
    try {
      validate(next)
      busy(true)
      const revision = await call<string>('plan_write', {
        id: next.id,
        text: JSON.stringify(next, null, 2) + '\n',
        revision: action === 'new' || next.baseline ? null : current.revision,
        baseline: next.baseline?.id || null,
      })
      if (next.baseline) {
        baseline(next.baseline.id)
        setBaselineForm(false)
        list((old) => [...old, { plan: next, revision }])
        return
      }
      if (action === 'new') {
        reset()
        creating(false)
        choose(next.id)
      } else {
        past(action === 'undo' ? undo.slice(0, -1) : [...undo.slice(-39), plan])
        future(action === 'undo' ? [...redo, plan] : action === 'redo' ? redo.slice(0, -1) : [])
      }
      list((old) => [
        ...old.filter((c) => c.plan.baseline || c.plan.id !== next.id),
        { plan: next, revision },
      ])
      const updated = next.items.find((i) => i.id === selected[0])
      if (action !== 'new') entry(updated, true)
      setPending(undefined)
      if (
        updated?.type === 'Milestone' &&
        updated.status === 'Completed' &&
        plan.items.find((i) => i.id === updated.id)?.status !== 'Completed' &&
        confirm('Milestone saved. Create a research snapshot including this achievement?')
      )
        preserve(updated)
    } catch (e) {
      report(e)
    } finally {
      busy(false)
    }
  }
  function preserve(row: Item) {
    const links = new Set([row.id, ...row.links, ...row.deps.map((d) => d.target)])
    let parent = row.parent
    while (parent) {
      links.add(parent)
      const p = visible.find((i) => i.id === parent)
      p?.links.forEach((l) => links.add(l))
      parent = p?.parent || ''
    }
    snapshot({ title: row.title, notes: row.description + '\n' + row.criteria, links: [...links] })
  }
  function propose(items: Item[]) {
    const next = { ...plan, items }
    try {
      validate(next)
      if (schedule(items).conflicts.length) setPending(next)
      else void write(next)
    } catch (e) {
      report(e)
    }
  }
  function change(key: Partial<Item>) {
    setPending(undefined)
    if (draft) {
      edit({ ...draft, ...key })
      modified(true)
    }
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    if (!draft) return
    if (
      draft.type === 'Milestone' &&
      draft.status === 'Completed' &&
      selectedRow?.status !== 'Completed' &&
      !confirm('Confirm that this milestone has been achieved?')
    )
      return
    const row = { ...draft, end: point(draft) ? draft.start : draft.end }
    if (row.status === 'Completed') {
      row.progress = 100
      row.actualEnd ||= localDay()
    }
    propose(selectedRow ? visible.map((i) => (i.id === row.id ? row : i)) : [...visible, row])
  }
  function dependency(target: string) {
    if (!draft || target.includes('::') || draft.id === target || draft.deps.some((d) => d.target === target))
      return
    change({ deps: [...draft.deps, { target, type: 'FS', lag: 0, soft: false }] })
    connect(false)
  }
  const reportText = plan
    ? [
        '# ' + plan.title,
        localDay(),
        ...rows.map((i) =>
          [
            '## ' + i.title,
            i.type + ' · ' + i.status + ' · ' + i.progress + '% (' + i.mode + ')',
            i.start + ' → ' + i.end,
            i.description,
            i.reason,
            i.links.map(title).join(', '),
          ].join('\n'),
        ),
        ...conflicts,
        ...(base ? changes(plan, base) : []),
        ...snaps
          .filter((s) => s.links.some((l) => visible.some((i) => i.id === l)))
          .map((s) => s.title + ' · ' + s.commit),
      ].join('\n\n')
    : ''
  function exportReport(format: string) {
    let text = reportText
    if (format === 'json') text = JSON.stringify({ plan, base, conflicts }, null, 2)
    if (format === 'csv')
      text = csv([
        ['Type', 'Title', 'Start', 'End', 'Status', 'Progress'],
        ...rows.map((i) => [i.type, i.title, i.start, i.end, i.status, String(i.progress)]),
      ])
    if (format === 'svg') {
      const start = Math.min(...rows.map((i) => day(i.start))),
        range = Math.max(...rows.map((i) => day(i.end))) - start + 1
      text =
        '<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="' +
        (rows.length * 36 + 30) +
        '">' +
        rows
          .map(
            (i, n) =>
              '<text x="5" y="' +
              (n * 36 + 25) +
              '">' +
              i.title.slice(0, 33).replaceAll('&', '&amp;').replaceAll('<', '&lt;') +
              '</text><rect x="' +
              (320 + (850 * (day(i.start) - start)) / range) +
              '" y="' +
              (n * 36 + 8) +
              '" height="19" width="' +
              Math.max(6, (850 * (day(i.end) - day(i.start) + 1)) / range) +
              '" fill="#32887c"/>',
          )
          .join('') +
        '</svg>'
    }
    void exportText(format, text)
      .then((p) => p && report('Exported ' + p))
      .catch(report)
  }
  const grouped = rows
    .filter((i) =>
      mode === 'Milestones'
        ? i.type === 'Milestone'
        : mode === 'Objectives'
          ? ['Objective', 'Work package', 'Deliverable'].includes(i.type)
          : mode === 'Deadlines'
            ? ['Milestone', 'Deliverable', 'Deadline'].includes(i.type)
            : true,
    )
    .sort((a, b) => a.end.localeCompare(b.end))
  const dates = all.filter(
    (n) => n.type === 'publication' && n.meta.deadline && Number.isFinite(day(n.meta.deadline)),
  )
  const agenda: CalendarEvent[] = [
    ...events,
    ...dates.map((n) => ({ path: n.path, date: n.meta.deadline, title: n.title, kind: 'deadline' as const })),
    ...rows.map((i) => ({ path: i.id, date: i.end, title: i.title, kind: 'deadline' as const })),
  ]
  const scoped = new Set(filter ? [filter] : [])
  if (filter) {
    let previous = -1
    while (previous !== scoped.size) {
      previous = scoped.size
      for (const i of rows) if (scoped.has(i.parent)) scoped.add(i.id)
    }
  }
  const display = rows
    .filter((i) => !filter || scoped.has(i.id))
    .map((i) => (i.id === filter ? { ...i, parent: '' } : i))
  const extras = display.flatMap((i) =>
    i.links
      .map((id) => index?.nodes.get(id))
      .filter((n) => n && ['task', 'publication', 'deadline'].includes(n.type))
      .map((n) => {
        const date = n!.meta.due || n!.meta.deadline
        return {
          ...item(date && Number.isFinite(day(date)) ? date : i.end, 'Deadline', n!.title),
          id: i.id + '::' + n!.id,
          parent: i.id,
          status: n!.meta.status,
          progress: n!.meta.status === 'Done' ? 100 : 0,
          color: '#bd8746',
        }
      }),
  )
  return (
    <div className={'planning ' + (full ? 'plan-full' : '')}>
      <div className="plan-tools">
        <strong>Research Roadmap</strong>
        <select
          aria-label="Roadmap"
          value={plan?.id || ''}
          onChange={(e) => {
            if (!discard()) return
            reset()
            choose(e.target.value)
          }}
        >
          {plans.map((c) => (
            <option key={c.plan.id} value={c.plan.id}>
              {c.plan.title}
            </option>
          ))}
        </select>
        <button disabled={dirty} onClick={() => creating(true)}>
          New roadmap
        </button>
        {plan && (
          <>
            <select aria-label="Roadmap view" value={mode} onChange={(e) => view(e.target.value)}>
              {modes.map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <button className="primary" onClick={() => add()}>
              + Item
            </button>
            <button onClick={() => setBaselineForm(true)}>Baseline</button>
            <select aria-label="Compare baseline" value={baseId} onChange={(e) => baseline(e.target.value)}>
              <option value="">No baseline</option>
              {catalog
                .filter((c) => c.plan.id === plan.id && c.plan.baseline)
                .map((c) => (
                  <option key={c.plan.baseline!.id} value={c.plan.baseline!.id}>
                    {c.plan.baseline!.title}
                  </option>
                ))}
            </select>
            <select value="" aria-label="Export roadmap" onChange={(e) => exportReport(e.target.value)}>
              <option value="">Export</option>
              {['md', 'pdf', 'svg', 'csv', 'json'].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <button onClick={() => expand(!full)}>{full ? 'Exit' : 'Full screen'}</button>
          </>
        )}
      </div>
      {(newPlan || !plan) && (
        <form
          className="plan-tools"
          onSubmit={(e) => {
            e.preventDefault()
            const data = new FormData(e.currentTarget)
            void write(
              {
                ...template(
                  String(data.get('title')),
                  String(data.get('template')),
                  String(data.get('date')),
                ),
                academic: Number(data.get('academic')),
              },
              'new',
            )
          }}
        >
          <input placeholder="Roadmap title" name="title" required />
          <select name="template">
            {Object.keys(templates).map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
          <input type="date" name="date" defaultValue={localDay()} required />
          <label>
            Academic start month <input name="academic" type="number" min="1" max="12" defaultValue={1} />
          </label>
          <button disabled={saving} className="primary">
            Create roadmap
          </button>
          {plan && (
            <button type="button" onClick={() => creating(false)}>
              Cancel
            </button>
          )}
        </form>
      )}
      {plan && (
        <>
          {baselineForm && (
            <form
              className="plan-tools"
              onSubmit={(e) => {
                e.preventDefault()
                const data = new FormData(e.currentTarget)
                void write({
                  ...plan,
                  items: rows,
                  baseline: {
                    id: crypto.randomUUID(),
                    created: new Date().toISOString(),
                    title: String(data.get('name')),
                    description: String(data.get('description')),
                    revision: review?.head || '',
                  },
                })
              }}
            >
              <input name="name" placeholder="Baseline name" required />
              <input name="description" placeholder="Reason for revision" />
              <button disabled={saving}>Preserve baseline</button>
              <button type="button" onClick={() => setBaselineForm(false)}>
                Cancel
              </button>
            </form>
          )}
          <div className="plan-tools">
            <select
              aria-label="Timeline scale"
              value={scale}
              onChange={(e) => zoom(e.target.value as keyof typeof scales)}
            >
              {Object.keys(scales).map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            <button onClick={() => go({ date: localDay() })}>Today</button>
            <input
              aria-label="Go to date"
              type="date"
              onChange={(e) => e.target.value && go({ date: e.target.value })}
            />
            <button disabled={!selectedRow} onClick={() => go({ date: selectedRow!.start })}>
              Go to item
            </button>
            <select
              aria-label="Focus branch"
              value={filter}
              onChange={(e) => {
                scope(e.target.value)
                zoom('Fit')
              }}
            >
              <option value="">Entire plan</option>
              {rows.map((i) => (
                <option key={i.id} value={i.id}>
                  {i.title}
                </option>
              ))}
            </select>
            <button
              disabled={!undo.length || dirty || saving}
              onClick={() => void write(undo.at(-1)!, 'undo')}
            >
              Undo
            </button>
            <button
              disabled={!redo.length || dirty || saving}
              onClick={() => void write(redo.at(-1)!, 'redo')}
            >
              Redo
            </button>
            <button
              onClick={() => {
                if (!trusted) {
                  trust(true)
                  return
                }
                show(!showSnaps)
              }}
            >
              {!trusted ? 'Load Git snapshots' : showSnaps ? 'Hide snapshots' : 'Show snapshots'}
            </button>
          </div>
          {pending && (
            <section className="plan-warning">
              <strong>Schedule conflicts</strong>
              {schedule(pending.items).conflicts.map((c) => (
                <div key={c}>{c}</div>
              ))}
              <button onClick={() => void write(pending)}>Keep proposed dates</button>
              <button onClick={() => setPending(undefined)}>Cancel</button>
            </section>
          )}
          <div className="plan-body">
            <div className="plan-main">
              {['Gantt', 'Critical path'].includes(mode) ? (
                <Timeline
                  items={[...display, ...extras]}
                  selected={selected}
                  base={base?.items}
                  jump={jump}
                  scale={scale}
                  snapshots={showSnaps ? snaps : []}
                  openSnapshot={(s) => snapshot({ id: s.id })}
                  critical={mode === 'Critical path' && !filter}
                  connect={linking ? dependency : undefined}
                  select={(key, multi) => {
                    if (key.includes('::')) {
                      open(key.split('::')[1])
                      return
                    }
                    if (multi) {
                      if (dirty) return
                      select(selected.includes(key) ? selected.filter((k) => k !== key) : [...selected, key])
                      return
                    }
                    if (dirty && key === draft?.id) return
                    entry(visible.find((i) => i.id === key))
                  }}
                  create={add}
                  change={(next) => {
                    const updates = visible.map((i) => {
                      const row = next.find((n) => n.id === i.id)
                      return row ? { ...i, start: row.start, end: row.end } : i
                    })
                    const changed = updates.filter(
                      (i, n) => i.start !== visible[n].start || i.end !== visible[n].end,
                    )
                    if (
                      changed.length &&
                      discard() &&
                      confirm(
                        'Apply schedule changes?\n' +
                          changed.map((i) => i.title + ' · ' + i.start + ' → ' + i.end).join('\n'),
                      )
                    )
                      propose(updates)
                  }}
                />
              ) : mode === 'Dependencies' ? (
                <DependencyGraph rows={visible} selected={selected[0] || ''} pick={(row) => entry(row)} />
              ) : mode === 'Calendar' ? (
                <Calendar
                  events={agenda}
                  day={dayPicked}
                  selectDay={pick}
                  open={(key) => {
                    const row = visible.find((i) => i.id === key)
                    if (row) entry(row)
                    else open(key)
                  }}
                  create={(kind, date) => createTask(date, kind)}
                />
              ) : mode === 'Report' ? (
                <pre>{reportText}</pre>
              ) : (
                <div className="plan-list">
                  {grouped.map((i) => {
                    const month = Number(i.end.slice(5, 7)),
                      year = Number(i.end.slice(0, 4))
                    const group =
                      mode === 'Quarterly'
                        ? year + ' Q' + Math.ceil(month / 3)
                        : mode === 'Academic year'
                          ? (month < plan.academic ? year - 1 : year) +
                            ' S' +
                            (1 + Math.floor(((month - plan.academic + 12) % 12) / 6))
                          : i.end
                    return (
                      <button key={i.id} onClick={() => entry(visible.find((r) => r.id === i.id))}>
                        {group} · {i.title} · {i.status} · {i.progress}%
                      </button>
                    )
                  })}
                  {mode === 'Deadlines' &&
                    agenda
                      .filter((e) => !visible.some((i) => i.id === e.path))
                      .map((e) => (
                        <button key={e.path} onClick={() => open(e.path)}>
                          {e.date} · {e.title}
                        </button>
                      ))}
                </div>
              )}
              {base && (
                <details>
                  <summary>Schedule variance · {base.baseline?.title}</summary>
                  <pre>{changes(plan, base).join('\n')}</pre>
                </details>
              )}
            </div>
            {draft && (
              <form className="plan-inspector" onSubmit={submit}>
                <div className="plan-tools">
                  <button className="primary" disabled={saving || conflict}>
                    Save item
                  </button>
                  <button type="button" onClick={() => entry()}>
                    Close
                  </button>
                </div>
                {conflict && (
                  <p className="warning">Plan changed externally. Copy your edits and reopen this item.</p>
                )}
                <label>
                  Title
                  <input required value={draft.title} onChange={(e) => change({ title: e.target.value })} />
                </label>
                <label>
                  Type
                  <select value={draft.type} onChange={(e) => change({ type: e.target.value })}>
                    {kinds.map((k) => (
                      <option key={k}>{k}</option>
                    ))}
                  </select>
                </label>
                <label>
                  Parent
                  <select value={draft.parent} onChange={(e) => change({ parent: e.target.value })}>
                    <option value="">Top level</option>
                    {visible
                      .filter((i) => i.id !== draft.id)
                      .map((i) => (
                        <option key={i.id} value={i.id}>
                          {i.title}
                        </option>
                      ))}
                  </select>
                </label>
                {(['start', 'end', 'actualStart', 'actualEnd'] as const)
                  .filter((k) => !point(draft) || !['end', 'actualStart'].includes(k))
                  .map((k) => (
                    <label key={k}>
                      {
                        {
                          start: point(draft) ? 'Target date' : 'Planned start',
                          end: 'Planned end',
                          actualStart: 'Actual start',
                          actualEnd: 'Actual finish',
                        }[k]
                      }
                      <input
                        type="date"
                        value={draft[k]}
                        required={k === 'start' || k === 'end'}
                        onChange={(e) => change({ [k]: e.target.value })}
                      />
                    </label>
                  ))}
                <label>
                  Status
                  <input
                    list="plan-status"
                    required
                    value={draft.status}
                    onChange={(e) => change({ status: e.target.value })}
                  />
                </label>
                <datalist id="plan-status">
                  {statuses.map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </datalist>
                {draft.type !== 'Milestone' && (
                  <>
                    <label>
                      Progress method
                      <select value={draft.mode} onChange={(e) => change({ mode: e.target.value })}>
                        {['Manual', 'Tasks', 'Children', 'Weighted', 'Milestones'].map((k) => (
                          <option key={k}>{k}</option>
                        ))}
                      </select>
                    </label>
                    {draft.mode === 'Manual' && (
                      <label>
                        Progress %
                        <input
                          type="number"
                          min={0}
                          max={100}
                          value={draft.progress}
                          onChange={(e) => change({ progress: +e.target.value })}
                        />
                      </label>
                    )}
                  </>
                )}
                <label>
                  Weight
                  <input
                    type="number"
                    min=".01"
                    step=".01"
                    value={draft.weight}
                    onChange={(e) => change({ weight: +e.target.value })}
                  />
                </label>
                <label>
                  Color
                  <input
                    type="color"
                    value={draft.color}
                    onChange={(e) => change({ color: e.target.value })}
                  />
                </label>
                {(
                  ['priority', 'category', 'tags', 'description', 'criteria', 'reason', 'details'] as const
                ).map((k) => (
                  <label key={k}>
                    {k === 'details'
                      ? draft.type === 'Risk'
                        ? 'Likelihood, impact, mitigation and contingency'
                        : 'Motivation, evidence, contribution and comments'
                      : k}
                    <textarea
                      rows={k === 'description' ? 4 : 1}
                      value={draft[k]}
                      onChange={(e) => change({ [k]: e.target.value })}
                    />
                  </label>
                ))}
                <h3>Predecessors</h3>
                <button type="button" onClick={() => connect(!linking)}>
                  {linking ? 'Pick predecessor on chart…' : 'Connect on chart'}
                </button>
                <select aria-label="Add predecessor" value="" onChange={(e) => dependency(e.target.value)}>
                  <option value="">Add predecessor</option>
                  {visible
                    .filter((i) => i.id !== draft.id)
                    .map((i) => (
                      <option value={i.id} key={i.id}>
                        {i.title}
                      </option>
                    ))}
                </select>
                {draft.deps.map((d) => {
                  function update(p: Partial<Dependency>) {
                    change({ deps: draft!.deps.map((x) => (x === d ? { ...x, ...p } : x)) })
                  }
                  return (
                    <div key={d.target}>
                      {title(d.target)}
                      <div className="plan-tools">
                        <select
                          value={d.type}
                          onChange={(e) => update({ type: e.target.value as Dependency['type'] })}
                        >
                          {['FS', 'SS', 'FF', 'SF'].map((k) => (
                            <option key={k}>{k}</option>
                          ))}
                        </select>
                        <input
                          type="number"
                          aria-label="Lag days"
                          value={d.lag}
                          onChange={(e) => update({ lag: +e.target.value })}
                        />
                        <label>
                          <input
                            type="checkbox"
                            checked={d.soft}
                            onChange={(e) => update({ soft: e.target.checked })}
                          />
                          Informational
                        </label>
                        <button
                          type="button"
                          onClick={() => change({ deps: draft.deps.filter((x) => x !== d) })}
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  )
                })}
                <p>
                  Successors ·{' '}
                  {visible
                    .filter((i) => i.deps.some((d) => d.target === draft.id))
                    .map((i) => i.title)
                    .join(', ') || 'None'}
                </p>
                <h3>Research links</h3>
                {draft.links.map((key) => (
                  <div key={key}>
                    <button type="button" onClick={() => open(key)}>
                      {title(key)} {tasks.get(key)}
                    </button>
                    <button
                      type="button"
                      onClick={() => change({ links: draft.links.filter((v) => v !== key) })}
                    >
                      ×
                    </button>
                  </div>
                ))}
                <input
                  placeholder="Find tasks, papers, projects…"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
                {all
                  .filter(
                    (n) =>
                      !draft.links.includes(n.id) &&
                      n.id !== draft.id &&
                      (query
                        ? [n.title, n.type, n.path].join(' ').toLowerCase().includes(query.toLowerCase())
                        : related?.id === n.id),
                  )
                  .slice(0, 18)
                  .map((n) => (
                    <button
                      type="button"
                      key={n.id}
                      onClick={() => change({ links: [...draft.links, n.id] })}
                    >
                      + {n.title} · {n.type}
                    </button>
                  ))}
                {selectedRow && (
                  <div className="plan-tools">
                    <button type="button" onClick={() => add(draft.start, draft.id)}>
                      Add child
                    </button>
                    <button type="button" onClick={() => createTask(draft.end)}>
                      New task
                    </button>
                    <button type="button" disabled={dirty} onClick={() => preserve(draft)}>
                      Snapshot
                    </button>
                    <button type="button" onClick={() => graph(draft.id)}>
                      Graph
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        const path = 'roadmaps/' + plan.id + '/' + draft.id + '.md'
                        try {
                          if (!paths.includes(path))
                            await call('save_file', {
                              path,
                              text: '# ' + draft.title + '\n\n[[' + draft.id + ']]\n',
                              revision: null,
                            })
                          open(path)
                        } catch (e) {
                          report(e)
                        }
                      }}
                    >
                      Markdown notes
                    </button>
                    {[-1, 1].map((delta) => (
                      <button
                        type="button"
                        key={delta}
                        disabled={dirty}
                        onClick={() => {
                          const order = [...visible],
                            pos = order.indexOf(selectedRow)
                          if (order[pos + delta]) {
                            order.splice(pos, 1)
                            order.splice(pos + delta, 0, selectedRow)
                            propose(order)
                          }
                        }}
                      >
                        {delta < 0 ? 'Move up' : 'Move down'}
                      </button>
                    ))}
                  </div>
                )}
              </form>
            )}
          </div>
          <small>
            {selectedRow?.title || plan.title} · {rows.length} items · {conflicts.length} conflicts ·{' '}
            {review?.head?.slice(0, 9) || 'Git not loaded'} · Gray baseline · Green actual ·{' '}
            {mode === 'Critical path' ? 'Orange scheduling path' : 'Double-click timeline to add'}
          </small>
        </>
      )}
    </div>
  )
}
