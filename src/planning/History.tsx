import { useEffect, useMemo, useState, useRef } from 'react'
import type { Core } from 'cytoscape'
import Markdown from 'react-markdown'
import { parse } from 'yaml'
import { Reader } from '../Reader'
import { call, type Document, type Paper } from '../api'
import { build, defaults, empty, extract, other, type Index, type Store, type Entity } from '../graph/model'
import { view } from '../graph/view'
import { Canvas } from '../graph/Canvas'
import { Timeline } from './Timeline'
import { changes, validate, type Snapshot, type Plan } from './model'
import { historyCall, blob, summary, exportText, type FileEntry } from './io'
import './planning.css'
export function reconstruct(files: FileEntry[]) {
  const records = [],
    plans: Plan[] = [],
    issues: string[] = []
  let store: Store = empty
  for (const f of files) {
    if (f.issue) issues.push(f.path + ' · ' + f.issue)
    try {
      if (f.path === 'knowledge/graph.json') {
        store = { ...empty, ...JSON.parse(f.text!) }
        continue
      }
      if (f.path.endsWith('/plan.json') && f.path.startsWith('roadmaps/')) {
        const plan = JSON.parse(f.text!)
        validate(plan)
        plans.push(plan)
      }
      if (
        f.text !== null ||
        /^(assets|code|experiments|results|datasets|figures)\//.test(f.path) ||
        /^projects\/[^/]+\/files\//.test(f.path)
      )
        records.push(...extract({ path: f.path, stamp: f.oid, modified: 0, text: f.text ?? undefined }))
    } catch (e) {
      issues.push(f.path + ' · ' + String(e))
    }
  }
  for (const r of records) delete r.node.meta.modified
  const index = build(records, store)
  return { index, plans, store, issues, files }
}
export function metrics(index: Index) {
  const totals: Record<string, number> = { entities: index.nodes.size, relationships: index.edges.length }
  for (const n of index.nodes.values()) {
    totals[n.type] = (totals[n.type] || 0) + 1
    if (['Completed', 'Done', 'Reviewed', 'Read'].includes(n.meta.status))
      totals[n.type + ' complete'] = (totals[n.type + ' complete'] || 0) + 1
  }
  return totals
}
function difference(a: Index, b: Index) {
  const lines: string[] = []
  for (const [id, n] of a.nodes) {
    const next = b.nodes.get(id)
    if (!next) lines.push('− ' + n.type + ' · ' + n.title)
    else if (JSON.stringify(n) !== JSON.stringify(next))
      lines.push(
        'Changed · ' +
          n.type +
          ' · ' +
          n.title +
          ' → ' +
          next.title +
          ' · ' +
          (n.meta.status || '') +
          ' → ' +
          (next.meta.status || ''),
      )
  }
  for (const [id, n] of b.nodes) if (!a.nodes.has(id)) lines.push('+ ' + n.type + ' · ' + n.title)
  const before = new Set(a.edges.map((e) => JSON.stringify(e))),
    after = new Set(b.edges.map((e) => JSON.stringify(e)))
  for (const [index, set, sign] of [
    [a, after, '−'],
    [b, before, '+'],
  ] as const)
    for (const e of index.edges)
      if (!set.has(JSON.stringify(e)))
        lines.push(
          sign +
            ' ' +
            index.nodes.get(e.source)?.title +
            ' → ' +
            e.type +
            ' → ' +
            index.nodes.get(e.target)?.title,
        )
  return lines.join('\n') || 'No indexed entity changes'
}
export async function loadRevision(hash: string) {
  return reconstruct(await historyCall<FileEntry[]>('tree', { hash }))
}
function HistoricalGraph({ index, store, open }: { index: Index; store: Store; open: (id: string) => void }) {
  const api = useRef<Core | undefined>(undefined)
  const [selected, pick] = useState('')
  const [o, set] = useState({ ...defaults, types: [] as string[] })
  const data = useMemo(() => view(index, o), [index, o])
  const [label, describe] = useState('')
  return (
    <>
      <div className="plan-tools">
        <select value={selected} onChange={(e) => pick(e.target.value)}>
          <option value="">Choose entity</option>
          {[...index.nodes.values()].map((n) => (
            <option key={n.id} value={n.id}>
              {n.title}
            </option>
          ))}
        </select>
        <button onClick={() => set({ ...o, center: '' })}>Global</button>
        <button disabled={!selected} onClick={() => set({ ...o, center: selected })}>
          Local
        </button>
        <button onClick={() => api.current?.fit()}>Fit</button>
        <button disabled={!selected} onClick={() => open(selected)}>
          Open
        </button>
        {label}
      </div>
      <Canvas
        api={api}
        {...data}
        options={o}
        store={store}
        selected={selected}
        path={[]}
        select={pick}
        open={open}
        edge={(e) => describe([e.type, e.description, e.evidence].filter(Boolean).join(' · '))}
        epoch={0}
        paused={false}
      />
      <div className="plan-tools">
        {index.adj.get(selected)?.map((e) => (
          <button key={e.id} onClick={() => pick(other(e, selected))}>
            {e.type} · {index.nodes.get(other(e, selected))?.title}
          </button>
        ))}
      </div>
    </>
  )
}
type State = ReturnType<typeof reconstruct>
export default function History({
  item,
  report,
  compareTo,
  unsaved,
}: {
  item: Snapshot
  report: (e: unknown) => void
  compareTo: string
  unsaved: boolean
}) {
  const [data, load] = useState<State>()
  const [mode, tab] = useState(compareTo ? 'Compare' : 'Overview')
  const [file, pick] = useState('')
  const [q, search] = useState('')
  const [text, display] = useState('')
  const [current, preview] = useState<Document>()
  const [compare, setCompare] = useState(compareTo || 'working')
  const [diff, result] = useState('')
  const [error, fail] = useState('')
  const [selectedPlan, choose] = useState('')
  const [image, setImage] = useState('')
  const hash = item.commit
  useEffect(() => {
    let stop = false
    loadRevision(hash)
      .then((state) => {
        if (!stop) load(state)
      })
      .catch((e) => fail(String(e)))
    return () => {
      stop = true
    }
  }, [hash])
  const selected = data?.files.find((f) => f.path === file)
  const pdf = file.endsWith('.pdf')
  useEffect(() => {
    let stop = false,
      url = ''
    display('')
    preview(undefined)
    setImage('')
    if (!selected || pdf) return
    if (selected.text !== null) display(selected.text)
    else if (selected.size > 16000000) display('Large artifact · export to inspect')
    else
      blob(hash, file)
        .then((bytes) => {
          if (stop) return
          if (/\.(jpg|jpeg|png|gif|webp)$/i.test(file)) {
            url = URL.createObjectURL(new Blob([bytes]))
            setImage(url)
          } else
            display(
              new Uint8Array(bytes).subarray(0, 4096).includes(0)
                ? 'Binary artifact'
                : new TextDecoder().decode(bytes),
            )
        })
        .catch((e) => {
          if (!stop) display(String(e))
        })
    return () => {
      stop = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [selected])
  if (error) return <p className="warning">{error}</p>
  if (!data) return <p>Loading historical metadata…</p>
  const { files, index, plans, store, issues } = data
  const plan = plans.find((p) => p.id === selectedPlan) || plans[0]
  const paperPath = file.replace(/original\.pdf$/, 'paper.yaml')
  const meta = pdf && files.find((f) => f.path === paperPath)?.text
  let paper: Paper | undefined
  if (meta) {
    try {
      paper = parse(meta)
    } catch {}
  }
  const annotations =
    files.find((f) => f.path === file.replace(/original\.pdf$/, 'annotations.json'))?.text || '[]'
  const open = (id: string) => {
    const node = index.nodes.get(id)
    if (!node) return
    if (node.path.endsWith('/plan.json')) {
      choose(node.path.split('/')[1])
      tab('Roadmap')
      return
    }
    const path = node.parent ? 'literature/papers/' + node.parent + '/original.pdf' : node.path
    if (path) {
      pick(path)
      tab('Files')
    } else report(node.description)
  }
  const stats = metrics(index)
  const reportBody = [
    '# ' + item.title,
    summary(item),
    '## Computed statistics',
    ...Object.entries(stats).map(([k, v]) => k + ' · ' + v),
    '## Recorded work',
    ...[...index.nodes.values()].map((n) => '- ' + n.type + ' · ' + n.title + ' · ' + (n.meta.status || '')),
    '## Availability',
    ...issues,
    ...index.issues.map((i) => i.message),
  ].join('\n')
  async function compareNow() {
    result('Comparing…')
    try {
      const raw = await historyCall<string>('compare', { left: hash, right: compare })
      let second: State
      if (compare === 'working') {
        const [delta, doc] = await call<[{ changed: { path: string; text?: string }[] }, Document | null]>(
          'graph_scan',
          { known: {} },
        )
        const work = delta.changed.map((f) => ({
          path: f.path,
          text: f.text ?? null,
          mode: '',
          oid: '',
          size: 0,
        }))
        if (doc) work.push({ path: 'knowledge/graph.json', text: doc.text, mode: '', oid: '', size: 0 })
        second = reconstruct(work)
      } else second = await loadRevision(compare)
      const variance = plans.flatMap((old) => {
        const next = second.plans.find((p) => p.id === old.id)
        return next ? changes(next, old) : []
      })
      result(
        [
          compare === 'working'
            ? 'Working files · includes uncommitted changes\n' +
              (await call('git_action', { action: 'status', argument: '' }))
            : compare,
          difference(index, second.index),
          ...variance,
          raw,
        ].join('\n'),
      )
    } catch (e) {
      result(String(e))
    }
  }
  return (
    <div className="planning">
      <div className="history-banner">
        HISTORICAL WORKSPACE · READ ONLY · {item.title} · {hash.slice(0, 12)} · {item.created.slice(0, 10)}
      </div>
      <div className="plan-tools">
        {['Overview', 'Files', 'Literature', 'Roadmap', 'Graph', 'Compare'].map((k) => (
          <button key={k} aria-pressed={mode === k} onClick={() => tab(k)}>
            {k}
          </button>
        ))}
        <select
          value=""
          aria-label="Snapshot report"
          onChange={(e) =>
            void exportText(
              e.target.value,
              e.target.value === 'json' ? JSON.stringify({ item, stats, issues }, null, 2) : reportBody,
            ).catch(report)
          }
        >
          <option value="">Report</option>
          {['md', 'html', 'pdf', 'json'].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
      </div>
      {mode === 'Overview' ? (
        <div className="history-summary">
          <pre>{summary(item)}</pre>
          <div className="stat-strip">
            {Object.entries(stats).map(([k, v]) => (
              <span key={k}>
                {k} <b>{v}</b>
              </span>
            ))}
          </div>
          <pre>{issues.join('\n')}</pre>
        </div>
      ) : mode === 'Graph' ? (
        <HistoricalGraph index={index} store={store} open={open} />
      ) : mode === 'Roadmap' ? (
        plan ? (
          <>
            <select value={plan.id} onChange={(e) => choose(e.target.value)}>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.title}
                </option>
              ))}
            </select>
            <Timeline
              items={plan.items}
              selected={[]}
              select={(id) => report(plan.items.find((i) => i.id === id)?.description || id)}
            />
          </>
        ) : (
          <p>No roadmap at this revision.</p>
        )
      ) : mode === 'Compare' ? (
        <>
          <div className="plan-tools">
            <input
              value={compare}
              placeholder="Commit hash or working"
              onChange={(e) => setCompare(e.target.value)}
            />
            <button onClick={() => void compareNow()}>Compare revisions</button>
          </div>
          <pre>{diff}</pre>
        </>
      ) : (
        <div className="plan-body">
          <aside className="plan-inspector">
            <input
              type="search"
              placeholder="Search historical files"
              value={q}
              onChange={(e) => search(e.target.value)}
            />
            {files
              .filter(
                (f) =>
                  (mode === 'Files' || f.path.startsWith('literature/')) &&
                  [f.path, f.text].join(' ').toLowerCase().includes(q.toLowerCase()),
              )
              .map((f) => (
                <button key={f.path} title={f.path} onClick={() => pick(f.path)}>
                  {f.path.endsWith('paper.yaml')
                    ? [...index.nodes.values()].find((n) => n.path === f.path)?.title || f.path
                    : f.path}
                </button>
              ))}
          </aside>
          <div className="plan-main">
            {selected && (
              <>
                <div className="plan-tools">
                  <small>
                    {file} · {selected.size} bytes
                  </small>
                  <button onClick={() => void historyCall('export_file', { hash, path: file }).catch(report)}>
                    Export file
                  </button>
                  {file.endsWith('paper.yaml') &&
                    files.some((f) => f.path === file.replace(/paper.yaml$/, 'original.pdf')) && (
                      <button onClick={() => pick(file.replace(/paper.yaml$/, 'original.pdf'))}>
                        Open PDF
                      </button>
                    )}
                  {file.endsWith('.md') && (
                    <button
                      disabled={unsaved}
                      onClick={async () => {
                        try {
                          const doc = await call<Document>('read_file', { path: file })
                          preview(doc)
                          result(await call<string>('git_action', { action: 'status', argument: '' }))
                        } catch (e) {
                          report(e)
                        }
                      }}
                    >
                      Review restore
                    </button>
                  )}
                </div>
                {pdf ? (
                  <Reader
                    key={file}
                    path={file}
                    paper={paper}
                    historical={{ hash, annotations }}
                    report={report}
                    connections={() => 0}
                    graph={() => {}}
                  />
                ) : image ? (
                  <img src={image} style={{ maxWidth: '100%' }} />
                ) : current ? (
                  <div className="restore">
                    <pre>
                      Working copy · {diff}
                      {'\n'}
                      {current.text}
                    </pre>
                    <pre>
                      Proposed replacement{'\n'}
                      {text}
                    </pre>
                    <button
                      disabled={unsaved}
                      onClick={async () => {
                        if (
                          confirm(
                            'Replace this working file with the historical version? This creates an uncommitted change.',
                          )
                        )
                          try {
                            await historyCall('restore', { hash, path: file, expected: current.revision })
                            preview(undefined)
                            report('Restored ' + file)
                          } catch (e) {
                            report(e)
                          }
                      }}
                    >
                      Confirm restore
                    </button>
                    <button onClick={() => preview(undefined)}>Cancel</button>
                  </div>
                ) : file.endsWith('.md') ? (
                  <article className="markdown">
                    <Markdown
                      components={{
                        img: ({ alt }) => <span>{alt}</span>,
                        a: ({ children }) => <span>{children}</span>,
                      }}
                    >
                      {text}
                    </Markdown>
                  </article>
                ) : (
                  <pre>{text}</pre>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
