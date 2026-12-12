import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react'
import type { Core } from 'cytoscape'
import { call } from '../api'
import { Canvas } from './Canvas'
import {
  defaults,
  relations,
  kinds,
  paths,
  other,
  type Options,
  type Entity,
  type Store,
  type Edge,
  type Index,
} from './model'
import { view, palette, analytics, matches, suggest } from './view'
import { exportGraph } from './export'
import './graph.css'

type Props = {
  index: Index
  store: Store
  save: (store: Store) => Promise<void>
  rebuild: () => void
  open: (node: Entity) => void
  report: (error: unknown) => void
  request: { id: string; action: string; passage?: string }
}
const toggle = (list: string[], key: string) =>
  list.includes(key) ? list.filter((v) => v !== key) : [...list, key]
function Picker({ nodes, choose, label }: { nodes: Entity[]; choose: (id: string) => void; label: string }) {
  const [q, set] = useState('')
  return (
    <div className="kg-search">
      <input
        type="search"
        placeholder={label}
        aria-label={label}
        value={q}
        onChange={(e) => set(e.target.value)}
      />
      {q && (
        <div>
          {nodes
            .filter((n) => matches(n, q))
            .slice(0, 40)
            .map((n) => (
              <button
                type="button"
                key={n.id}
                onClick={() => {
                  choose(n.id)
                  set('')
                }}
              >
                {n.title}
                <small>
                  {n.type} · {n.meta.project || n.path || n.id}
                </small>
              </button>
            ))}
        </div>
      )}
    </div>
  )
}
export default function Graph({ index, store, save, rebuild, open, report, request }: Props) {
  const api = useRef<Core | undefined>(undefined)
  const [options, set] = useState(defaults)
  const patch = (v: Partial<Options>) => set((o) => ({ ...o, ...v }))
  const [selected, select] = useState('')
  const [inspect, show] = useState(true)
  const [filters, filter] = useState(false)
  const [full, fullscreen] = useState(false)
  const [epoch, reset] = useState(0)
  const [paused, pause] = useState(false)
  const [history, remember] = useState<string[]>([])
  const [edge, inspectEdge] = useState<Edge>()
  const [draft, edit] = useState<Edge>()
  const [creating, create] = useState(false)
  const [path, highlight] = useState<string[]>([])
  const [destination, target] = useState('')
  const [limit, depth] = useState(6)
  const [viewName, name] = useState('')
  const [busy, working] = useState(false)
  const [pinned, pin] = useState<string[]>([])
  const [merge, mergeInto] = useState('')
  const [checkResults, checks] = useState<string[]>([])
  const [revision, preview] = useState('')
  const [file, sourceFile] = useState('')
  const [custom, customize] = useState(false)
  const [pathCount, count] = useState(5)
  const all = useMemo(() => [...index.nodes.values()], [index])
  const types = useMemo(() => [...new Set(all.map((n) => n.type))].sort(), [all])
  const typesOfEdges = [
    ...new Set([...relations, ...Object.keys(store.styles), ...index.edges.map((e) => e.type)]),
  ]
  const visible = useMemo(() => view(index, options), [index, options])
  const current = index.nodes.get(selected)
  const links = index.adj.get(selected) || []
  const suggestions = useMemo(
    () => (current && options.suggest ? suggest(current, index, store.rejected) : []),
    [current, options.suggest, index, store],
  )
  const edges = useMemo(
    () => [
      ...visible.edges,
      ...suggestions.filter(
        (e) => visible.nodes.some((n) => n.id === e.target) && visible.nodes.includes(current!),
      ),
    ],
    [suggestions, visible],
  )
  const stats = useMemo(() => analytics(index), [index])
  const routes = useMemo(
    () => (selected && destination ? paths(index, selected, destination, limit, pathCount) : []),
    [index, selected, destination, limit, pathCount],
  )
  const title = (id: string) => index.nodes.get(id)?.title || id
  async function checkCommits() {
    const results: string[] = []
    working(true)
    try {
      for (const node of all.filter((n) => n.type === 'commit')) {
        try {
          await revisionText(node, node.meta.file)
        } catch (error) {
          results.push(node.title + ' · ' + String(error))
        }
      }
      checks(results.length ? results : ['All referenced revisions available'])
    } finally {
      working(false)
    }
  }
  async function revisionText(node: Entity, file?: string) {
    const projects = all.filter(
      (n) => n.meta.folder && [n.meta.folder, n.id, n.title].includes(node.meta.project),
    )
    if (projects.length > 1) throw Error('Ambiguous project. Use the project ID.')
    const project = projects[0]
    if (node.meta.project && !project) throw Error('Referenced project is unavailable')
    const path =
      project?.meta.mode === 'files' && file && !file.startsWith('projects/')
        ? 'projects/' + project.meta.folder + '/files/' + file
        : file
    return call<string>('graph_revision', {
      folder: project?.meta.mode === 'files' ? null : project?.meta.folder || null,
      hash: node.meta.commit,
      file: path || null,
    })
  }
  async function verify(node: Entity, file?: string) {
    try {
      preview(await revisionText(node, file))
    } catch (error) {
      report(error)
    }
  }
  function focus(id: string) {
    preview('')
    sourceFile(index.nodes.get(id)?.meta.file || '')
    select(id)
    show(true)
    inspectEdge(undefined)
    edit(undefined)
    create(false)
    target('')
    highlight([])
    mergeInto('')
    const cy = api.current
    if (cy?.hasElementWithId(id)) {
      cy.center(cy.getElementById(id))
    }
  }
  function local(id: string) {
    remember((h) => [options.center, ...h].slice(0, 40))
    patch({ center: id, types: id ? [] : defaults.types, expanded: [], collapsed: [], hidden: [] })
    focus(id)
  }
  function start(id: string, to = '') {
    edit({ source: id, target: to, id: '', origin: 'manual', type: 'related_to' })
    show(true)
    inspectEdge(undefined)
  }
  useEffect(() => {
    const node =
      request.id &&
      (index.nodes.get(request.id) ||
        all.find((n) => n.path === request.id || n.aliases.includes(request.id)))
    if (request.id && !node) {
      report('Entity unavailable. Rebuild the graph or check its file.')
      return
    }
    if (request.action === 'global' && options.center) local('')
    if (node) {
      local(node.id)
      if (request.action === 'add') start(node.id)
    }
    if (request.action === 'concept') {
      create(true)
      show(true)
    }
  }, [request])
  useEffect(() => {
    if (selected && !current) {
      focus('')
      report('Selected entity is no longer available.')
    }
    if (options.center && !index.nodes.has(options.center)) patch({ center: '' })
  }, [index])
  async function persist(changes: Partial<Store>, done?: () => void) {
    if (busy) return
    working(true)
    try {
      await save({ ...store, ...changes })
      done?.()
    } catch (error) {
      report(error)
    } finally {
      working(false)
    }
  }
  function openEdge(e: Edge) {
    show(true)
    inspectEdge(e)
    edit(undefined)
    create(false)
    highlight([e.id])
  }
  function choose(id: string) {
    if (draft) {
      edit({ ...draft, target: id })
      return
    }
    focus(id)
  }
  function commit(e: FormEvent) {
    e.preventDefault()
    if (!draft || !draft.target || !index.nodes.has(draft.source) || !index.nodes.has(draft.target)) return
    const now = new Date().toISOString()
    const next = {
      ...draft,
      id: draft.id || crypto.randomUUID(),
      created: draft.created || now,
      modified: now,
      origin: 'manual',
      undirected: store.styles[draft.type]?.undirected || draft.undirected || false,
    }
    if (
      store.edges.some(
        (r) =>
          r.id !== next.id && r.type === next.type && r.source === next.source && r.target === next.target,
      )
    ) {
      report('This relationship already exists.')
      return
    }
    void persist({ edges: [...store.edges.filter((r) => r.id !== next.id), next] }, () => {
      edit(undefined)
      openEdge(next)
    })
  }
  async function concept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const value = (key: string) => String(form.get(key) || '').trim()
    const list = (key: string) =>
      value(key)
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean)
    const id = crypto.randomUUID()
    const fields = {
      id,
      title: value('title'),
      type: value('type'),
      aliases: list('aliases'),
      tags: list('tags'),
      created: new Date().toISOString().slice(0, 10),
      description: value('description'),
      relationships: current ? [{ type: 'references', target: current.id }] : [],
    }
    const text =
      '---\n' +
      Object.entries(fields)
        .map(([k, v]) => k + ': ' + JSON.stringify(v))
        .join('\n') +
      '\n---\n\n# ' +
      fields.title +
      '\n\n' +
      fields.description +
      '\n'
    try {
      await call('save_file', { path: 'knowledge/' + fields.type + '-' + id + '.md', text, revision: null })
      create(false)
      rebuild()
      report('Created ' + fields.title)
    } catch (error) {
      report(error)
    }
  }
  function rows(items: Edge[]) {
    return items.map((e) => {
      const id = other(e, selected)
      return (
        <div className="kg-row" key={e.id}>
          <button onClick={() => focus(id)}>
            {title(id)}
            <small>{index.nodes.get(id)?.type}</small>
          </button>
          <button onClick={() => openEdge(e)}>
            {(e.target === selected && store.styles[e.type]?.inverse) ||
              e.label ||
              store.styles[e.type]?.label ||
              e.type}
          </button>
        </div>
      )
    })
  }
  const activeEdge =
    edge?.origin === 'manual'
      ? index.edges.find((e) => e.id === edge.id) || store.edges.find((e) => e.id === edge.id)
      : edge
  const o = options
  return (
    <div
      className={'kg' + (full ? ' kg-full' : '')}
      onKeyDown={(e) => {
        if (e.key === 'Escape') fullscreen(false)
      }}
    >
      <div className="kg-tools">
        <button onClick={() => filter(!filters)} aria-pressed={filters}>
          Filters
        </button>
        <button onClick={() => local('')} aria-pressed={!o.center}>
          Global
        </button>
        <button disabled={!selected} onClick={() => local(selected)} aria-pressed={!!o.center}>
          Local
        </button>
        {!!o.center && (
          <label>
            Depth{' '}
            <input
              type="number"
              min={1}
              max={10}
              value={o.depth}
              onChange={(e) => patch({ depth: Math.max(1, Math.min(10, +e.target.value)) })}
            />
          </label>
        )}
        <button
          disabled={!history.length}
          onClick={() => {
            const id = history[0]
            remember(history.slice(1))
            patch({ center: id, types: id ? [] : defaults.types })
            focus(id)
          }}
        >
          Back
        </button>
        <Picker nodes={all} label="Search graph" choose={choose} />
        <select aria-label="Layout" value={o.layout} onChange={(e) => patch({ layout: e.target.value })}>
          {['Force', 'Circle', 'Hierarchy', 'Radial', 'Type', 'Project', 'Chronological'].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <button onClick={() => api.current?.fit(undefined, 40)}>Fit</button>
        <button onClick={() => api.current?.reset()}>Reset</button>
        {[0.8, 1.25].map((k) => (
          <button
            key={k}
            onClick={() => {
              const c = api.current!
              c.zoom({ level: c.zoom() * k, renderedPosition: { x: c.width() / 2, y: c.height() / 2 } })
            }}
          >
            {k < 1 ? '−' : '+'}
          </button>
        ))}
        <button
          onClick={() => {
            create(true)
            show(true)
            edit(undefined)
          }}
        >
          + Concept
        </button>
        <button disabled={!selected} onClick={() => start(selected)}>
          + Link
        </button>
        <select
          aria-label="Export graph"
          value=""
          onChange={(e) => {
            if (e.target.value)
              void exportGraph(api.current!, e.target.value, visible.nodes, visible.edges)
                .then((p) => p && report('Exported ' + p))
                .catch(report)
          }}
        >
          <option value="">Export</option>
          {['png', 'svg', 'json', 'nodes.csv', 'edges.csv', 'graphml', 'gexf', 'md'].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <button onClick={() => show(!inspect)} aria-pressed={inspect}>
          Inspector
        </button>
        <button onClick={() => fullscreen(!full)}>{full ? 'Exit' : 'Full screen'}</button>
      </div>
      <div className="kg-body">
        {filters && (
          <aside>
            <button onClick={() => set(defaults)}>Reset filters</button>
            <details open>
              <summary>Entities · legend</summary>
              {types.map((t) => (
                <label key={t}>
                  <input
                    type="checkbox"
                    checked={!o.types.includes(t)}
                    onChange={() => patch({ types: toggle(o.types, t) })}
                  />
                  <input
                    type="color"
                    value={store.colors[t] || palette[t] || '#869baa'}
                    onChange={(e) => void persist({ colors: { ...store.colors, [t]: e.target.value } })}
                  />
                  {t} ({all.filter((n) => n.type === t).length})
                </label>
              ))}
            </details>
            <details>
              <summary>Relationships</summary>
              <select value={o.origin} onChange={(e) => patch({ origin: e.target.value })}>
                <option value="">All origins</option>
                {['manual', 'markdown', 'metadata', 'bibliography'].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
              <button onClick={() => patch({ edges: o.edges.length ? [] : typesOfEdges })}>
                {o.edges.length ? 'Show all' : 'Hide all'}
              </button>
              {typesOfEdges.map((t) => (
                <label key={t}>
                  <input
                    type="checkbox"
                    checked={!o.edges.includes(t)}
                    onChange={() => patch({ edges: toggle(o.edges, t) })}
                  />
                  {t} ({index.edges.filter((e) => e.type === t).length})
                </label>
              ))}
            </details>
            <details>
              <summary>Metadata</summary>
              {[
                'tag',
                'project',
                'topic',
                'collections',
                'year',
                'created',
                'modified',
                'status',
                'favorite',
                'relevance',
              ].map((k) => (
                <label key={k}>
                  {k}
                  <input
                    value={o.filters[k] || ''}
                    onChange={(e) => patch({ filters: { ...o.filters, [k]: e.target.value } })}
                  />
                </label>
              ))}
            </details>
            <select value={o.isolation} onChange={(e) => patch({ isolation: e.target.value })}>
              {['All', 'Connected', 'Isolated'].map((k) => (
                <option key={k}>{k}</option>
              ))}
            </select>
            {(['labels', 'evidence', 'suggest'] as const).map((k) => (
              <label key={k}>
                <input type="checkbox" checked={o[k]} onChange={() => patch({ [k]: !o[k] })} />
                {{ labels: 'Edge labels', evidence: 'Evidence mode', suggest: 'Suggest by tag' }[k]}
              </label>
            ))}
            <details>
              <summary>Layout settings</summary>
              <select value={o.size} onChange={(e) => patch({ size: e.target.value })}>
                {['Fixed', 'Connections', 'Type', 'Importance', 'Relevance'].map((k) => (
                  <option key={k}>{k}</option>
                ))}
              </select>
              {(['repulsion', 'distance', 'strength', 'gravity', 'collision', 'width'] as const).map((k) => (
                <label key={k}>
                  {k}
                  <input
                    type="range"
                    min={0.01}
                    step={0.01}
                    max={defaults[k] * 4}
                    value={o[k]}
                    onChange={(e) => patch({ [k]: +e.target.value })}
                  />
                </label>
              ))}
              <button
                onClick={() => {
                  pause(!paused)
                  reset((v) => v + 1)
                }}
              >
                {paused ? 'Resume' : 'Pause layout'}
              </button>
            </details>
            <details open>
              <summary>Saved views</summary>
              <input placeholder="View name" value={viewName} onChange={(e) => name(e.target.value)} />
              <button
                disabled={busy || !viewName.trim()}
                onClick={() =>
                  void persist({ views: { ...store.views, [viewName.trim()]: o } }, () => name(''))
                }
              >
                Save view
              </button>
              {Object.entries(store.views).map(([k, v]) => (
                <div key={k}>
                  <button
                    onClick={() => {
                      set({ ...defaults, ...v })
                      focus(v.center)
                    }}
                  >
                    {k}
                  </button>
                  <button
                    onClick={() => {
                      const views = { ...store.views }
                      delete views[k]
                      void persist({ views })
                    }}
                  >
                    ×
                  </button>
                </div>
              ))}
            </details>
            <button onClick={() => patch({ hidden: [], collapsed: [] })}>
              Restore hidden ({o.hidden.length})
            </button>
          </aside>
        )}
        <Canvas
          api={api}
          nodes={visible.nodes}
          edges={edges}
          options={o}
          selected={selected}
          store={store}
          path={path}
          select={choose}
          edge={openEdge}
          open={(id) => {
            if (!draft) open(index.nodes.get(id)!)
          }}
          epoch={epoch}
          paused={paused}
        />
        {inspect && (
          <aside className="kg-inspector">
            {creating && (
              <form onSubmit={concept}>
                <h3>New entity</h3>
                <select name="type">
                  {kinds.map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
                <input name="title" required placeholder="Title" />
                <input name="aliases" placeholder="Aliases, comma separated" />
                <input name="tags" placeholder="Tags, comma separated" />
                <textarea
                  name="description"
                  placeholder="Definition and observations"
                  defaultValue={request.passage || ''}
                />
                {current && <small>References {current.title}</small>}
                <button className="primary">Create</button>
                <button type="button" onClick={() => create(false)}>
                  Cancel
                </button>
              </form>
            )}
            {draft && (
              <form onSubmit={commit}>
                <h3>{draft.id ? 'Edit' : 'Add'} relationship</h3>
                <Picker nodes={all} label="Change source" choose={(id) => edit({ ...draft, source: id })} />
                <button
                  type="button"
                  onClick={() => edit({ ...draft, source: draft.target, target: draft.source })}
                  disabled={!draft.target}
                >
                  Reverse direction
                </button>
                <strong>{title(draft.source)}</strong>
                <select value={draft.type} onChange={(e) => edit({ ...draft, type: e.target.value })}>
                  {typesOfEdges.map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
                <strong>{title(draft.target) || 'Select a target on the canvas'}</strong>
                <Picker nodes={all} label="Find target" choose={choose} />
                {(['label', 'description', 'evidence', 'confidence'] as const).map((k) => (
                  <input
                    key={k}
                    placeholder={k}
                    value={draft[k] || ''}
                    onChange={(e) => edit({ ...draft, [k]: e.target.value })}
                  />
                ))}
                <label>
                  <input
                    type="checkbox"
                    checked={!!draft.undirected}
                    onChange={(e) => edit({ ...draft, undirected: e.target.checked })}
                  />
                  Undirected
                </label>
                <button className="primary" disabled={busy || !draft.target}>
                  Save relationship
                </button>
                <button type="button" onClick={() => edit(undefined)}>
                  Cancel
                </button>
                <button type="button" onClick={() => customize(true)}>
                  New relationship type
                </button>
              </form>
            )}
            {custom && (
              <form
                onSubmit={(event) => {
                  event.preventDefault()
                  const data = new FormData(event.currentTarget)
                  const key = String(data.get('name'))
                  if (typesOfEdges.includes(key)) {
                    report('Type already exists')
                    return
                  }
                  const style = {
                    label: String(data.get('label')),
                    description: String(data.get('description')),
                    inverse: String(data.get('inverse')),
                    color: String(data.get('color')),
                    line: String(data.get('line')),
                    undirected: data.has('undirected'),
                  }
                  void persist({ styles: { ...store.styles, [key]: style } }, () => {
                    customize(false)
                    if (draft) edit({ ...draft, type: key })
                  })
                }}
              >
                {['name', 'label', 'description', 'inverse', 'color'].map((k) => (
                  <input
                    key={k}
                    name={k}
                    type={k === 'color' ? 'color' : 'text'}
                    required={k === 'name' || k === 'label'}
                    placeholder={k}
                  />
                ))}
                <select name="line">
                  <option>solid</option>
                  <option>dashed</option>
                  <option>dotted</option>
                </select>
                <label>
                  <input type="checkbox" name="undirected" />
                  Undirected
                </label>
                <button>Save type</button>
              </form>
            )}
            {activeEdge && !draft && (
              <section>
                <h3>{activeEdge.type}</h3>
                <button onClick={() => focus(activeEdge.source)}>{title(activeEdge.source)}</button>{' '}
                {activeEdge.undirected ? '—' : '→'}{' '}
                <button onClick={() => focus(activeEdge.target)}>{title(activeEdge.target)}</button>
                <p>
                  {activeEdge.origin} · {activeEdge.label} {activeEdge.description}
                </p>
                <p>
                  {activeEdge.evidence} {activeEdge.confidence}
                </p>
                {activeEdge.origin === 'manual' && (
                  <>
                    <button onClick={() => edit(activeEdge)}>Edit</button>
                    <button
                      onClick={() => {
                        if (confirm('Remove this relationship?'))
                          void persist({ edges: store.edges.filter((r) => r.id !== activeEdge.id) }, () =>
                            inspectEdge(undefined),
                          )
                      }}
                    >
                      Remove
                    </button>
                  </>
                )}
                {activeEdge.origin === 'suggestion' && (
                  <>
                    <button onClick={() => start(activeEdge.source, activeEdge.target)}>
                      Review & accept
                    </button>
                    <button
                      onClick={() =>
                        void persist({ rejected: [...store.rejected, activeEdge.id] }, () =>
                          inspectEdge(undefined),
                        )
                      }
                    >
                      Reject
                    </button>
                  </>
                )}
              </section>
            )}
            {current && !draft && (
              <section>
                <small>
                  {current.type} · {current.meta.status}
                </small>
                <h2>{current.title}</h2>
                {!visible.nodes.includes(current) && (
                  <button onClick={() => set({ ...defaults, types: [], center: selected })}>
                    Hidden by filters · Reveal
                  </button>
                )}
                <p>{current.description}</p>
                {current.type === 'paper' && (
                  <small>
                    {links.filter((e) => index.nodes.get(other(e, selected))?.type === 'quotation').length}{' '}
                    quotations ·{' '}
                    {links.filter((e) => index.nodes.get(other(e, selected))?.type === 'annotation').length}{' '}
                    annotations
                  </small>
                )}
                {current.type === 'commit' && (
                  <>
                    <button onClick={() => void verify(current)}>Verify commit</button>
                    <input
                      placeholder="File at revision"
                      value={file}
                      onChange={(e) => sourceFile(e.target.value)}
                    />
                    <button disabled={!file} onClick={() => void verify(current, file)}>
                      Read source at commit
                    </button>
                    <pre>{revision}</pre>
                  </>
                )}
                <div className="kg-tools">
                  <button
                    className="primary"
                    onClick={() => (current.type === 'commit' ? void verify(current) : open(current))}
                  >
                    Open
                  </button>
                  <button onClick={() => local(selected)}>Local graph</button>
                  <button onClick={() => focus(selected)}>Center</button>
                  <button
                    onClick={() => {
                      const n = api.current!.getElementById(selected)
                      if (n.locked()) n.unlock()
                      else n.lock()
                      pin(toggle(pinned, selected))
                    }}
                  >
                    {pinned.includes(selected) ? 'Unpin' : 'Pin'}
                  </button>
                  <button
                    onClick={() =>
                      patch({
                        hidden: [...o.hidden, selected],
                        center: o.center === selected ? '' : o.center,
                      })
                    }
                  >
                    Hide
                  </button>
                  {o.center && (
                    <>
                      <button onClick={() => patch({ expanded: toggle(o.expanded, selected) })}>
                        {o.expanded.includes(selected) ? 'Undo expand' : 'Expand'}
                      </button>
                      <button onClick={() => patch({ collapsed: toggle(o.collapsed, selected) })}>
                        {o.collapsed.includes(selected) ? 'Restore branch' : 'Collapse'}
                      </button>
                    </>
                  )}
                  <button
                    onClick={() =>
                      void navigator.clipboard
                        .writeText('[[' + selected + '|' + current.title + ']]')
                        .catch(report)
                    }
                  >
                    Copy link
                  </button>
                </div>
                <details>
                  <summary>Metadata</summary>
                  <p>{current.id}</p>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      const alias = String(new FormData(e.currentTarget).get('alias')).trim()
                      if (alias)
                        void persist({
                          aliases: {
                            ...store.aliases,
                            [selected]: [...new Set([...(store.aliases[selected] || []), alias])],
                          },
                        })
                    }}
                  >
                    <input name="alias" placeholder="Old title or path" />
                    <button disabled={busy}>Add reference alias</button>
                  </form>
                  {Object.entries(current.meta).map(([k, v]) => (
                    <p key={k}>
                      {k} · {v}
                    </p>
                  ))}
                </details>
                {['Incoming', 'Outgoing'].map((k, i) => {
                  const group = links.filter((e) => (i ? e.source : e.target) === selected || e.undirected)
                  return (
                    <details key={k} open>
                      <summary>
                        {k} ({group.length})
                      </summary>
                      {rows(group)}
                    </details>
                  )
                })}
                {suggestions.length > 0 && (
                  <details open>
                    <summary>Unconfirmed suggestions</summary>
                    {rows(suggestions)}
                  </details>
                )}
                <details>
                  <summary>Find connection</summary>
                  <label>
                    Max depth
                    <input
                      type="number"
                      min="1"
                      max="12"
                      value={limit}
                      onChange={(e) => depth(Math.min(12, Math.max(1, +e.target.value)))}
                    />
                  </label>
                  <label>
                    Paths
                    <input
                      type="number"
                      min="1"
                      max="20"
                      value={pathCount}
                      onChange={(e) => count(Math.min(20, Math.max(1, +e.target.value)))}
                    />
                  </label>
                  <Picker nodes={all} label="Destination" choose={target} />
                  {destination && (
                    <p>
                      {title(destination)} · {routes.length} paths
                    </p>
                  )}
                  {routes.map((route, i) => {
                    let at = selected
                    return (
                      <button
                        key={i}
                        onClick={() => {
                          set({ ...defaults, types: [] })
                          highlight(route.map((e) => e.id))
                        }}
                      >
                        {route
                          .map((e) => {
                            at = other(e, at)
                            return e.type + ' · ' + title(at)
                          })
                          .join(' / ')}
                      </button>
                    )
                  })}
                </details>
                {current.type === 'concept' && (
                  <details>
                    <summary>Merge into another concept</summary>
                    <Picker
                      nodes={all.filter((n) => n.type === 'concept' && n.id !== selected)}
                      label="Surviving concept"
                      choose={mergeInto}
                    />
                    {merge && (
                      <button
                        onClick={() => {
                          if (
                            confirm(
                              'Redirect ' +
                                links.length +
                                ' relationships to ' +
                                title(merge) +
                                '? Both source files are retained.',
                            )
                          )
                            void persist(
                              {
                                redirects: {
                                  ...Object.fromEntries(
                                    Object.entries(store.redirects).map(([k, v]) => [
                                      k,
                                      v === selected ? merge : v,
                                    ]),
                                  ),
                                  [selected]: merge,
                                },
                                aliases: {
                                  ...store.aliases,
                                  [merge]: [
                                    ...(store.aliases[merge] || []),
                                    current.title,
                                    current.path,
                                    ...current.aliases,
                                    ...(store.aliases[selected] || []),
                                  ],
                                },
                              },
                              () => focus(merge),
                            )
                        }}
                      >
                        Merge into {title(merge)}
                      </button>
                    )}
                  </details>
                )}
              </section>
            )}
            {!current && !draft && !creating && (
              <p>Select an entity to inspect its relationships. Double-click to open it.</p>
            )}
            <details>
              <summary>Analytics</summary>
              <p>
                {stats.components} components · {stats.isolated} isolated
              </p>
              <h3>Most connected</h3>
              {stats.top.map((n) => (
                <button key={n.id} onClick={() => focus(n.id)}>
                  {n.title} · {index.adj.get(n.id)?.length}
                </button>
              ))}
              <h3>Missing links ({stats.missing.length})</h3>
              {stats.missing.slice(0, 30).map((n) => (
                <button key={n.id} onClick={() => focus(n.id)}>
                  {n.title} · no {stats.rules[n.type].join(' or ')}
                </button>
              ))}
            </details>
            <details>
              <summary>Maintenance ({index.issues.length})</summary>
              <button onClick={rebuild}>Rebuild index</button>
              <button disabled={busy} onClick={() => void checkCommits()}>
                Check Git revisions
              </button>
              {checkResults.map((item, i) => (
                <p key={i}>{item}</p>
              ))}
              {index.issues.slice(0, 100).map((issue, i) => (
                <button
                  key={i}
                  onClick={() => {
                    if (issue.edge?.origin === 'manual') openEdge(issue.edge)
                    else if (issue.source) focus(issue.source)
                  }}
                >
                  {issue.message}
                </button>
              ))}
            </details>
          </aside>
        )}
      </div>
      <small>
        {visible.nodes.length} / {all.length} entities · {visible.edges.length} relationships ·{' '}
        {o.center ? 'Local · ' + title(o.center) : 'Global'} · {index.issues.length} issues
      </small>
    </div>
  )
}
