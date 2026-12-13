import { useState, useEffect } from 'react'
import { type Store, type Index, type Entity, relations, other } from '../graph/model'
import { type Paper } from '../api'
import { fresh, trace, now, uid, templates, matrix, type Science, type Batch, records } from './model'
import MatrixEditor from './Matrix'
import Screening from './Screening'
import Discovery from './Discovery'
import './style.css'
type Props = {
  store: Store
  index: Index
  save: (s: Store) => Promise<void>
  papers: Paper[]
  open: (n: Entity) => void
  read: (p: Paper) => void
  focus: { id: string }
  graph: (id: string) => void
  refresh: () => Promise<void>
  plan: (id: string) => void
}
export type Shared = {
  papers: Paper[]
  index: Index
  data: Science
  edit: (
    id: string,
    action: string,
    apply: (s: Science, g: Store) => void,
    detail?: string,
  ) => Promise<boolean>
  visit: (id: string) => void
  read: (p: Paper) => void
  fail: (e: unknown) => void
}
export const options = (items: string[]) => items.map((x) => <option key={x}>{x}</option>)
export const fields = (form: HTMLFormElement) =>
  Object.fromEntries(new FormData(form)) as Record<string, string>
const sections = ['Provenance', 'Matrices', 'Systematic reviews', 'Discovery']
export default function Studio({
  store,
  index,
  save,
  papers,
  open,
  read,
  focus,
  graph,
  refresh,
  plan,
}: Props) {
  const [page, setPage] = useState(0),
    [selected, set] = useState(focus.id),
    [filter, search] = useState(''),
    [mid, mselect] = useState(''),
    [rid, rselect] = useState(''),
    [error, issue] = useState(''),
    [busy, wait] = useState(false)
  useEffect(() => {
    set(focus.id)
    const a = store.science
    if (a?.matrices.some((x) => x.id === focus.id)) {
      mselect(focus.id)
      setPage(1)
    } else if (a?.reviews.some((x) => x.id === focus.id)) {
      rselect(focus.id)
      setPage(2)
    } else setPage(0)
  }, [focus])
  const data = store.science || fresh(),
    nodes = [...index.nodes.values()],
    node = index.nodes.get(selected),
    m = data.matrices.find((x) => x.id === mid) || data.matrices[0],
    r = data.reviews.find((x) => x.id === rid) || data.reviews[0]
  const fail = (e: unknown) => issue(String(e))
  async function edit(id: string, action: string, apply: (s: Science, g: Store) => void, detail = '') {
    try {
      wait(true)
      issue('')
      const g = structuredClone(store),
        s = (g.science ??= fresh())
      apply(s, g)
      s.audit.push({ id, action, at: now(), detail })
      await save(g)
      return true
    } catch (e) {
      fail(e)
      return false
    } finally {
      wait(false)
    }
  }
  function visit(id: string) {
    const n = index.nodes.get(id)
    if (!n) {
      fail('Missing reference · ' + id)
      return
    }
    if (n.parent && n.meta.checksum && papers.find((p) => p.id === n.parent)?.checksum !== n.meta.checksum) {
      fail('Attachment missing or changed. Verify the original PDF.')
      return
    }
    if (n.type === 'matrix') {
      mselect(id)
      setPage(1)
      return
    }
    if (n.type === 'review') {
      rselect(id)
      setPage(2)
      return
    }
    if (n.path || n.type === 'research-snapshot') open(n)
    else {
      set(id)
      setPage(0)
    }
  }
  const shared = { data, index, edit, visit, read, papers, fail }
  const choices = nodes
    .filter((n) => (n.type + ' ' + n.title + ' ' + n.id).toLowerCase().includes(filter.toLowerCase()))
    .map((n) => (
      <option key={n.id} value={n.id}>
        {n.type} · {n.title}
      </option>
    ))
  const adjacent = index.adj.get(selected) || []
  const own = data.entities.find((e) => e.id === selected)
  const missing = new Set(
    [
      ...store.edges.flatMap((e) => [e.source, e.target]),
      ...data.matrices.flatMap((m) => [...m.rows, ...Object.values(m.cells).flatMap((c) => c.sources)]),
      ...data.reviews.flatMap(records),
      ...data.reviews.flatMap((r) => r.history.flatMap((h) => (h.source ? [h.source] : []))),
    ].filter((id) => !index.nodes.has(id)),
  )
  const stale = nodes.filter(
    (n) => n.parent && n.meta.checksum && papers.find((p) => p.id === n.parent)?.checksum !== n.meta.checksum,
  )
  const unsupported = nodes.filter(
    (n) =>
      n.type === 'claim' &&
      !index.adj.get(n.id)?.some((e) => e.target === n.id && ['supports', 'evidence_for'].includes(e.type)),
  )
  const batch = (b: Batch) =>
    edit(
      r.id,
      'Import batch',
      (s) => {
        const review = s.reviews.find((x) => x.id === r.id)!
        if (review.batches.some((x) => x.id === b.id)) throw Error('Batch already recorded')
        review.batches.push(b)
      },
      b.id,
    )
  return (
    <div className="science">
      <nav>
        {sections.map((x, i) => (
          <button
            key={x}
            aria-pressed={page === i}
            onClick={() => {
              issue('')
              setPage(i)
            }}
          >
            {x}
          </button>
        ))}
      </nav>
      {error && <p role="alert">{error}</p>}
      <fieldset disabled={busy}>
        {page === 0 && (
          <>
            <h2>Research provenance</h2>
            <p>Select a workspace item to trace its sources. Links document reasoning, not validation.</p>
            <input
              placeholder="Filter entities and link targets"
              value={filter}
              onChange={(e) => search(e.target.value)}
            />
            <select aria-label="Focus" value={selected} onChange={(e) => set(e.target.value)}>
              <option value="">Choose an entity</option>
              {choices}
            </select>
            <details>
              <summary>
                Integrity · {unsupported.length} claims without support · {missing.size} missing references ·{' '}
                {stale.length} changed attachments
              </summary>
              {stale.map((n) => (
                <p key={n.id}>Check PDF · {n.title}</p>
              ))}
              {unsupported.map((n) => (
                <button key={n.id} onClick={() => set(n.id)}>
                  {n.title}
                </button>
              ))}
              {[...missing].map((id) => (
                <p key={id}>Missing · {id}</p>
              ))}
            </details>
            {selected && !node && <p role="alert">Waiting for index or missing item · {selected}</p>}
            {node && (
              <article key={selected}>
                <small>
                  {node.type} · {selected}
                </small>
                <h2>{node.title}</h2>
                {node.meta.quote && (
                  <blockquote>
                    {node.meta.quote} · p. {node.meta.page}
                  </blockquote>
                )}
                {own && (
                  <p>
                    {own.description} · {own.meta.status}
                  </p>
                )}
                {!own && <button onClick={() => visit(selected)}>Open source</button>}
                <button onClick={() => graph(selected)}>Local graph</button>
                <button onClick={() => plan(selected)}>Roadmap</button>
                {node.parent && <button onClick={() => setPage(1)}>Extract into matrix</button>}
                {own && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault()
                      const v = fields(e.currentTarget)
                      void edit(
                        selected,
                        'Revise interpretation',
                        (s) => {
                          const n = s.entities.find((n) => n.id === selected)!
                          n.description = v.notes
                          n.meta.status = v.status
                          n.meta.modified = now()
                        },
                        JSON.stringify(v),
                      )
                    }}
                  >
                    <textarea name="notes" defaultValue={own.description} />
                    <input name="status" defaultValue={own.meta.status} placeholder="Research status" />
                    <button>Save revision</button>
                  </form>
                )}
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    const v = fields(e.currentTarget)
                    void edit(
                      selected,
                      'Connect',
                      (_, g) => {
                        if (
                          !index.nodes.has(v.target) ||
                          v.target === selected ||
                          adjacent.some(
                            (a) => a.source === selected && a.target === v.target && a.type === v.type,
                          )
                        )
                          throw Error('Choose a distinct target and relationship')
                        g.edges.push({
                          id: uid(),
                          origin: 'manual',
                          source: selected,
                          target: v.target,
                          type: v.type,
                          created: now(),
                          description: v.reason,
                          confidence: v.confidence,
                          evidence: node.parent ? selected : undefined,
                        })
                      },
                      JSON.stringify(v),
                    )
                  }}
                >
                  <select name="type">
                    {options([...new Set([...relations, ...Object.keys(store.styles)])])}
                  </select>
                  <select required name="target">
                    <option value="">Target</option>
                    {choices}
                  </select>
                  <input name="reason" placeholder="Justification / verification" />
                  <input name="confidence" placeholder="Confidence" />
                  <button>Link →</button>
                </form>
                {adjacent.map((a) => (
                  <div key={a.id}>
                    {a.source === selected ? '→' : '←'} {a.type}{' '}
                    <button onClick={() => set(other(a, selected))}>
                      {index.nodes.get(other(a, selected))?.title}
                    </button>{' '}
                    {a.description} {a.confidence} {a.created}
                    {a.origin === 'manual' && (
                      <button
                        onClick={() =>
                          void edit(
                            selected,
                            'Unlink',
                            (_, g) => {
                              g.edges = g.edges.filter((x) => x.id !== a.id)
                            },
                            JSON.stringify(a),
                          )
                        }
                      >
                        Unlink
                      </button>
                    )}
                  </div>
                ))}
                <div className="pair">
                  {[true, false].map((up) => (
                    <div key={String(up)}>
                      <h3>{up ? 'Upstream' : 'Downstream'}</h3>
                      {trace(index, selected, up).map((x) => (
                        <div key={x.id} style={{ paddingLeft: Math.min(8, x.depth) * 10 }}>
                          {x.edge.type}{' '}
                          <button onClick={() => set(x.id)}>{index.nodes.get(x.id)?.title}</button>
                        </div>
                      ))}
                    </div>
                  ))}
                </div>
                <details>
                  <summary>Timeline</summary>
                  {data.audit
                    .filter((a) => a.id === selected || a.detail.includes(selected))
                    .map((a) => (
                      <p key={a.at}>
                        {a.at} · {a.action} · {a.detail}
                      </p>
                    ))}
                </details>
              </article>
            )}
            <form
              onSubmit={async (e) => {
                e.preventDefault()
                const v = fields(e.currentTarget),
                  id = uid()
                if (
                  await edit(
                    id,
                    'Create ' + v.kind,
                    (s, g) => {
                      s.entities.push({
                        id,
                        type: v.kind,
                        title: v.title,
                        path: '',
                        aliases: [],
                        tags: [],
                        description: v.notes,
                        meta: { created: now(), status: 'Draft' },
                      })
                      if (node)
                        g.edges.push({
                          source: selected,
                          target: id,
                          id: uid(),
                          origin: 'manual',
                          type: v.relation,
                          created: now(),
                          evidence: node.parent ? selected : undefined,
                        })
                    },
                    JSON.stringify({ ...v, source: selected }),
                  )
                ) {
                  search('')
                  set(id)
                }
              }}
            >
              <h3>Create {node ? 'from selection' : ''}</h3>
              {node && (
                <select name="relation">
                  {options([
                    'evidence_for',
                    'supports',
                    'contradicts',
                    'motivates',
                    'limits',
                    'produces',
                    'tests',
                    'reported_in',
                  ])}
                </select>
              )}
              <select name="kind">
                {options(
                  'evidence claim hypothesis question assumption gap limitation conclusion methodology result dataset figure table decision manuscript-section'.split(
                    ' ',
                  ),
                )}
              </select>
              <input required name="title" placeholder="Title" />
              <textarea name="notes" placeholder="Your interpretation" />
              <button>Create</button>
            </form>
          </>
        )}
        {(page === 1 || page === 2) && (
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              const v = fields(e.currentTarget),
                mat = matrix(v.title, v.template),
                id = page === 1 ? mat.id : uid()
              if (
                await edit(id, 'Create ' + sections[page], (s) => {
                  s.matrices.push(mat)
                  if (page === 2)
                    s.reviews.push({
                      title: v.title,
                      id,
                      protocol: '',
                      quality: [],
                      history: [],
                      batches: [],
                      matrix: mat.id,
                    })
                })
              ) {
                mselect(mat.id)
                if (page === 2) rselect(id)
              }
            }}
          >
            <input required name="title" placeholder="Project name" />
            <select name="template" defaultValue={page === 2 ? 'Systematic' : 'General'}>
              {options(Object.keys(templates))}
            </select>
            <button>Create {page === 1 ? 'matrix' : 'review and extraction matrix'}</button>
          </form>
        )}
        {page === 1 && m && (
          <>
            <select value={m.id} onChange={(e) => mselect(e.target.value)}>
              {data.matrices.map((x) => (
                <option value={x.id} key={x.id}>
                  {x.title}
                </option>
              ))}
            </select>
            <MatrixEditor key={m.id} {...shared} m={m} source={node} />
          </>
        )}
        {page >= 2 && r && (
          <label>
            Active review
            <select value={r.id} onChange={(e) => rselect(e.target.value)}>
              {data.reviews.map((x) => (
                <option value={x.id} key={x.id}>
                  {x.title}
                </option>
              ))}
            </select>
          </label>
        )}
        {page === 2 && r && (
          <Screening
            {...shared}
            key={r.id}
            refresh={refresh}
            r={r}
            batch={batch}
            extract={() => {
              mselect(r.matrix)
              setPage(1)
            }}
          />
        )}
        {page === 3 && <Discovery {...shared} refresh={refresh} batch={r ? batch : undefined} />}
      </fieldset>
    </div>
  )
}
