import { useEffect, useState, useRef } from 'react'
import { call } from '../api'
import type { Index } from '../graph/model'
import { historyCall, type Review, type Request } from './io'
import type { Snapshot } from './model'
import { metrics, loadRevision } from './History'
import './planning.css'
export default function Snapshots({
  request,
  open,
  report,
  unsaved,
  index,
  onCatalog,
  roadmap,
}: {
  request: Request
  open: (s: Snapshot, compare?: string) => void
  report: (e: unknown) => void
  unsaved: boolean
  index?: Index
  onCatalog: (s: Snapshot[]) => void
  roadmap: (id: string) => void
}) {
  const [review, setReview] = useState<Review>()
  const [catalog, list] = useState<Snapshot[]>([])
  const [selected, select] = useState('')
  const [mode, view] = useState('Timeline')
  const [query, filter] = useState('')
  const [draft, edit] = useState<Snapshot>()
  const [message, setMessage] = useState('')
  const [commit, include] = useState(false)
  const [busy, work] = useState('')
  const [details, show] = useState('')
  const [checks, check] = useState<Record<string, string>>({})
  const [counts, count] = useState<Record<string, Record<string, number>>>({})
  const [metric, measure] = useState('entities')
  const [compare, pair] = useState('working')
  const [remoteTag, remote] = useState('')
  async function sync(operation: string, tag: string) {
    const args = { operation, tag }
    const preview = await historyCall<string>('sync', args)
    if (operation === 'discover') {
      show(preview)
      return
    }
    if (confirm(preview + '\nProceed?')) {
      await historyCall('sync', { ...args, approval: preview })
      await refresh()
      show('Completed ' + operation + ' · ' + tag)
    }
  }
  const [branch, name] = useState('')
  const [trusted, trust] = useState(false)
  const cancel = useRef(false)
  const item = catalog.find((s) => s.id === selected) || catalog[0]
  const candidates = [...(index?.nodes.values() || [])]
  const label = (id: string) => index?.nodes.get(id)?.title || id
  async function refresh() {
    const [info, items] = await Promise.all([
      historyCall<Review>('review'),
      historyCall<Snapshot[]>('catalog'),
    ])
    list(items)
    onCatalog(items)
    setReview(info)
    return info
  }
  async function run(title: string, fn: () => Promise<void>) {
    if (busy) return
    cancel.current = false
    work(title)
    try {
      await fn()
    } catch (e) {
      show(String(e))
      report(e)
    } finally {
      work('')
    }
  }
  function create(hash = review?.head || 'HEAD') {
    const title = request.title || ''
    edit({
      id: '',
      title,
      description: title,
      notes: request.notes || '',
      tag:
        'research/' +
        new Date().toISOString().slice(0, 10) +
        '-' +
        title.toLowerCase().replace(/[^a-z0-9]+/g, '-'),
      commit: hash,
      links: request.links || [],
      tags: [],
      category: 'Research milestone',
      author: '',
      created: '',
      branch: '',
      problem: '',
      dependencies: [],
    })
    include(false)
    setMessage('')
    show('')
  }
  useEffect(() => {
    if (request.id) {
      select(request.id)
      edit(undefined)
    } else if (request.title) create()
  }, [request])
  useEffect(() => {
    if (trusted)
      void run('Loading local repository', async () => {
        await refresh()
      })
  }, [trusted, request])
  useEffect(() => {
    show('')
  }, [selected])
  async function register() {
    if (!draft || !review || unsaved) return
    if (
      !draft.tag ||
      draft.tag.startsWith('-') ||
      draft.tag.includes('..') ||
      /[\s~^:?*\[\\]/.test(draft.tag)
    )
      throw Error('Check the Git tag name.')
    const latest = await historyCall<Review>('review')
    if (JSON.stringify(latest) !== JSON.stringify(review)) {
      setReview(latest)
      throw Error('Repository changed. Review the updated status and try again.')
    }
    if (catalog.some((s) => s.tag === draft.tag)) throw Error('This tag already exists.')
    let hash = draft.commit
    if (commit) {
      if (
        !message.trim() ||
        !confirm('Stage and commit all eligible files, then tag the resulting commit?\n' + latest.status)
      )
        return
      hash = (await call<string>('git_action', { action: 'commit-all', argument: message })).trim()
      include(false)
      edit({ ...draft, commit: hash })
      await refresh()
    } else if (!confirm('Tag ' + hash + '? Uncommitted changes will be excluded.')) return
    const saved = await historyCall<Snapshot>('create', {
      item: {
        ...draft,
        commit: hash,
        created: new Date().toISOString(),
        dependencies:
          hash === latest.head || commit
            ? latest.dependencies
            : ['Independent revisions unavailable for historical registration'],
      },
    })
    edit(undefined)
    select(saved.id)
    await refresh()
    report('Created ' + saved.tag + ' · ' + saved.commit)
  }
  async function verify(s: Snapshot) {
    let offset = 0,
      total = 0,
      pointers = 0
    const issues: string[] = []
    do {
      if (cancel.current) return
      const batch = await historyCall<{ issues: string[]; total: number; pointers: number }>('verify', {
        item: s,
        offset,
      })
      offset += 512
      total = batch.total
      pointers += batch.pointers
      issues.push(...batch.issues)
      work('Checking ' + Math.min(offset, total) + ' / ' + total)
    } while (offset < total)
    if (cancel.current) return
    const state = await loadRevision(s.commit)
    issues.push(...state.index.issues.map((i) => i.message))
    count((prev) => ({ ...prev, [s.id]: metrics(state.index) }))
    const status = issues.length ? 'Partially available · ' + issues.length + ' issues' : 'Verified locally'
    check((prev) => ({ ...prev, [s.id]: status }))
    show([status, total + ' tracked entries · ' + pointers + ' LFS pointers', ...issues].join('\n'))
  }
  const visible = catalog.filter((s) =>
    [JSON.stringify(s), s.links.map(label).join(' '), checks[s.id]]
      .join(' ')
      .toLowerCase()
      .includes(query.toLowerCase()),
  )
  const max = Math.max(1, ...visible.map((s) => counts[s.id]?.[metric] || 0))
  const history = review?.commits.split('\n').filter(Boolean) || []
  if (!trusted)
    return (
      <div className="planning">
        <h2>Research Snapshots</h2>
        <p>Review local Git history, annotated tags and working changes in a trusted workspace.</p>
        <button onClick={() => trust(true)}>Enable Git for snapshots</button>
      </div>
    )
  return (
    <div className="planning">
      <div className="plan-tools">
        <strong>Research Snapshots</strong>
        <button className="primary" disabled={!review || !!busy} onClick={() => create()}>
          Create snapshot
        </button>
        <button
          onClick={() =>
            void run('Refreshing', async () => {
              await refresh()
            })
          }
        >
          Refresh
        </button>
        <select value={mode} onChange={(e) => view(e.target.value)}>
          {['Timeline', 'Table', 'Commits', 'Evolution'].map((k) => (
            <option key={k}>{k}</option>
          ))}
        </select>
        <input placeholder="Filter snapshots" value={query} onChange={(e) => filter(e.target.value)} />
        <button
          onClick={() =>
            void run('Checking archive', async () =>
              show(JSON.stringify(await historyCall('verify_archive'), null, 2)),
            )
          }
        >
          Verify archive
        </button>
        {busy && (
          <span>
            {busy} <button onClick={() => (cancel.current = true)}>Stop after batch</button>
          </span>
        )}
      </div>
      {review && !draft && (
        <details>
          <summary>Synchronize tags</summary>
          <div className="plan-tools">
            <button onClick={() => void run('Checking upstream', () => sync('discover', ''))}>
              Discover remote tags
            </button>
            <input placeholder="Remote tag" value={remoteTag} onChange={(e) => remote(e.target.value)} />
            <button
              disabled={!remoteTag}
              onClick={() => void run('Fetch tag', () => sync('fetch', remoteTag))}
            >
              Fetch tag
            </button>
            {item && (
              <button onClick={() => void run('Review push', () => sync('push', item.tag))}>
                Review push · {item.tag}
              </button>
            )}
          </div>
        </details>
      )}
      {draft && review ? (
        <form
          className="snapshot-form"
          onSubmit={(e) => {
            e.preventDefault()
            void run('Registering snapshot', register)
          }}
        >
          <section>
            <h2>Preserve research state</h2>
            {(['title', 'tag', 'category', 'commit', 'description', 'notes'] as const).map((k) => (
              <label key={k}>
                {k === 'notes' ? 'Markdown notes · achievements, limitations, next steps' : k}
                {['description', 'notes'].includes(k) ? (
                  <textarea
                    rows={k === 'notes' ? 6 : 2}
                    value={draft[k]}
                    onChange={(e) => edit({ ...draft, [k]: e.target.value })}
                  />
                ) : (
                  <input
                    required
                    value={draft[k]}
                    disabled={k === 'commit' && commit}
                    onChange={(e) => edit({ ...draft, [k]: e.target.value })}
                  />
                )}
              </label>
            ))}
            <label>
              Tags
              <input
                value={draft.tags.join(',')}
                onChange={(e) => edit({ ...draft, tags: e.target.value.split(',') })}
              />
            </label>
            <label>
              Linked entities
              <select
                value=""
                onChange={(e) => edit({ ...draft, links: [...new Set([...draft.links, e.target.value])] })}
              >
                <option value="">Add entity</option>
                {candidates.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.type} · {n.title}
                  </option>
                ))}
              </select>
            </label>
            {draft.links.map((l) => (
              <button
                type="button"
                key={l}
                onClick={() => edit({ ...draft, links: draft.links.filter((x) => x !== l) })}
              >
                {label(l)} ×
              </button>
            ))}
          </section>
          <section>
            <h2>Review current workspace</h2>
            <pre>{review.status}</pre>
            <p>
              Existing commits exclude all staged, unstaged and untracked changes. Commit first to include a
              newly completed milestone.
            </p>
            <pre>
              {review.ignored && 'Ignored paths\n' + review.ignored}
              {review.dependencies.join('\n')}
            </pre>
            <label>
              <input type="checkbox" checked={commit} onChange={(e) => include(e.target.checked)} /> Commit
              all eligible changes before tagging
            </label>
            {commit && (
              <input
                placeholder="Commit message"
                value={message}
                onChange={(e) => setMessage(e.target.value)}
                required
              />
            )}
            {unsaved && <p className="warning">Save open editors before creating a snapshot.</p>}
            <button className="primary" disabled={unsaved || !!busy}>
              Review and create
            </button>
            <button type="button" disabled={!!busy} onClick={() => edit(undefined)}>
              Cancel
            </button>
            <pre>{details}</pre>
          </section>
        </form>
      ) : (
        <div className="plan-body">
          <aside className="plan-inspector snap-timeline">
            {visible.map((s) => (
              <button
                key={s.id}
                aria-pressed={s.id === item?.id}
                onClick={() => {
                  select(s.id)
                  view('Timeline')
                }}
              >
                <small>
                  {s.created.slice(0, 10)} · {s.category}
                </small>
                <strong>{s.title}</strong>
                <small>
                  {s.tag} · {s.commit.slice(0, 9)}
                </small>
                {checks[s.id] || s.problem || 'Pending verification'}
              </button>
            ))}
          </aside>
          <div className="history-summary">
            {mode === 'Commits' ? (
              history.map((line) => (
                <div key={line}>
                  <button onClick={() => create(line.split(' ')[0])}>Snapshot</button>
                  <button
                    onClick={() =>
                      open({
                        id: line.split(' ')[0],
                        title: line.slice(41),
                        commit: line.split(' ')[0],
                        created: line.slice(41, 51),
                        tag: '',
                        category: 'Commit',
                        links: [],
                        author: '',
                        branch: '',
                        notes: '',
                        description: '',
                        dependencies: [],
                        problem: '',
                        tags: [],
                      })
                    }
                  >
                    {line}
                  </button>
                </div>
              ))
            ) : mode === 'Evolution' ? (
              <>
                <button
                  onClick={() =>
                    void run('Calculating', async () => {
                      for (const s of visible) {
                        if (cancel.current) break
                        const state = await loadRevision(s.commit)
                        count((prev) => ({ ...prev, [s.id]: metrics(state.index) }))
                      }
                    })
                  }
                >
                  Calculate from revisions
                </button>
                <select value={metric} onChange={(e) => measure(e.target.value)}>
                  {[...new Set(['entities', ...Object.values(counts).flatMap(Object.keys)])].map((k) => (
                    <option key={k}>{k}</option>
                  ))}
                </select>
                {visible
                  .slice()
                  .reverse()
                  .map((s) => (
                    <button className="metric" key={s.id} onClick={() => open(s)}>
                      {s.title}
                      <meter min={0} max={max} value={counts[s.id]?.[metric] || 0} />
                      {counts[s.id]?.[metric] ?? '—'}
                    </button>
                  ))}
              </>
            ) : mode === 'Table' ? (
              <table>
                <tbody>
                  {visible.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <button onClick={() => open(s)}>{s.title}</button>
                      </td>
                      <td>{s.created}</td>
                      <td>{s.tag}</td>
                      <td>{s.branch}</td>
                      <td>{s.commit.slice(0, 10)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            ) : item ? (
              <>
                <h2>{item.title}</h2>
                <p>{item.description}</p>
                <pre>
                  {item.tag} · {item.commit}
                  {'\n'}
                  {item.created} · {item.author} · {item.branch}
                </pre>
                <div className="plan-tools">
                  <button className="primary" onClick={() => open(item)}>
                    Open historical workspace
                  </button>
                  <button onClick={() => void run('Verifying', () => verify(item))}>Verify integrity</button>
                  <button
                    onClick={() =>
                      void run('Creating TAR', async () =>
                        show(JSON.stringify(await historyCall('archive', { tag: item.tag }), null, 2)),
                      )
                    }
                  >
                    Export TAR
                  </button>
                </div>
                <p>{item.problem || checks[item.id] || 'Pending verification'}</p>
                <pre>{item.notes}</pre>
                {item.links.map((l) => (
                  <button key={l} onClick={() => roadmap(l)}>
                    {label(l)}
                  </button>
                ))}
                <div className="plan-tools">
                  <input list="snapshot-options" value={compare} onChange={(e) => pair(e.target.value)} />
                  <datalist id="snapshot-options">
                    <option value="working" />
                    {catalog.map((s) => (
                      <option key={s.id} value={s.commit}>
                        {s.title}
                      </option>
                    ))}
                  </datalist>
                  <button onClick={() => open(item, compare)}>Compare with revision</button>
                </div>
                <div className="plan-tools">
                  <input
                    placeholder="New branch name"
                    value={branch}
                    onChange={(e) => name(e.target.value)}
                  />
                  <button
                    disabled={!branch}
                    onClick={() =>
                      void run('Creating branch', async () => {
                        await historyCall('branch', { hash: item.commit, name: branch })
                        show('Branch created · ' + branch)
                      })
                    }
                  >
                    Create branch
                  </button>
                </div>
              </>
            ) : (
              <p>Create your first snapshot from a local commit.</p>
            )}
            <pre>{details}</pre>
          </div>
        </div>
      )}
    </div>
  )
}
