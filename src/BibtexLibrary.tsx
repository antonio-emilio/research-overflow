import { useEffect, useState, type FormEvent } from 'react'
import { ArrowLeft, FileUp, Plus } from 'lucide-react'
import { call, localDay } from './api'

type Query = { id: string; name: string; database: string; expression: string }
type Bibtex = { filename: string; contents: string }
type Counts = { new: number; duplicate: number; skipped: number }
type Row = { key: string; title: string; result: 'new' | 'duplicate' | 'skipped'; reason: string; matchedId: string | null }
type Run = { id: string; date: string; filename: string; counts: Counts; rows: Row[]; complete: boolean }
type Preview = { counts: Counts; rows: Row[]; signature: string; alreadyImported: boolean; resumable: boolean }
const labels = { new: 'New', duplicate: 'Duplicate', skipped: 'Skipped' } as const

function ResultRows({ rows, openPaper }: { rows: Row[]; openPaper: (id: string) => void }) {
  if (!rows.length) return <p>No bibliography entries found.</p>
  return <div className="bibtex-results"><table><thead><tr><th>Entry</th><th>Result</th><th>Reason</th></tr></thead>
    <tbody>{rows.map((row, index) => <tr key={index}><td>{row.matchedId && !row.matchedId.startsWith('#')
      ? <button className="link-button" onClick={() => openPaper(row.matchedId!)}>{row.title || row.key}</button> : row.title || row.key}
      {row.title && <small>{row.key}</small>}</td><td>{labels[row.result]}</td><td>{row.reason || 'Metadata only'}</td></tr>)}</tbody>
  </table></div>
}

function ImportChart({ runs }: { runs: Run[] }) {
  const completed = runs.filter(run => run.complete)
  if (!completed.length) return null
  const max = Math.max(1, ...completed.map(run => run.counts.new + run.counts.duplicate + run.counts.skipped))
  return <section className="bibtex-chart"><h2>Articles by execution</h2><p>New articles, duplicates and skipped entries</p>
    {completed.map(run => <div className="bibtex-chart-row" key={run.id}>
      <span>{run.date}<small title={run.filename}>{run.filename}</small></span>
      <div className="bibtex-bar" aria-hidden="true">
        {(['new', 'duplicate', 'skipped'] as const).map(key => <span key={key} data-result={key} style={{ width: `${100 * run.counts[key] / max}%` }} />)}
      </div>
      <span>{run.counts.new} new · {run.counts.duplicate} duplicate · {run.counts.skipped} skipped</span>
    </div>)}
  </section>
}

export function BibtexLibrary({ back, refresh, openPaper }: {
  back: () => void; refresh: () => Promise<void>; openPaper: (id: string) => void
}) {
  const [queries, setQueries] = useState<Query[]>([])
  const [queryId, setQueryId] = useState('')
  const [runs, setRuns] = useState<Run[]>([])
  const [date, setDate] = useState(localDay)
  const [file, setFile] = useState<Bibtex>()
  const [preview, setPreview] = useState<Preview>()
  const [creating, setCreating] = useState(false)
  const [name, setName] = useState('')
  const [database, setDatabase] = useState('')
  const [expression, setExpression] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [outcome, setOutcome] = useState('')
  const query = queries.find(item => item.id === queryId)

  useEffect(() => {
    let cancelled = false
    call<Query[]>('bibliography_queries').then(queries => {
      if (!cancelled) { setQueries(queries); setQueryId(queries[0]?.id ?? '') }
    }).catch(error => { if (!cancelled) setError(String(error)) })
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    let cancelled = false
    setRuns([])
    if (queryId) call<Run[]>('bibliography_runs', { id: queryId }).then(runs => {
      if (!cancelled) setRuns(runs)
    }).catch(error => { if (!cancelled) setError(String(error)) })
    return () => { cancelled = true }
  }, [queryId])

  async function create(event: FormEvent) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const item = await call<Query>('create_bibliography_query', { name, database, expression })
      setQueries(current => [...current, item])
      setQueryId(item.id)
      setCreating(false)
      setName('')
      setDatabase('')
      setExpression('')
      setPreview(undefined)
      setOutcome('')
    } catch (error) { setError(String(error)) }
    finally { setBusy(false) }
  }

  async function pick() {
    setBusy(true)
    setError('')
    try {
      const selected = await call<Bibtex | null>('pick_bibtex')
      if (selected) { setFile(selected); setPreview(undefined); setOutcome('') }
    } catch (error) { setError(String(error)) }
    finally { setBusy(false) }
  }

  async function review(event: FormEvent) {
    event.preventDefault()
    if (!file || !queryId) return
    setBusy(true)
    setError('')
    setOutcome('')
    try { setPreview(await call<Preview>('preview_bibliography_run', { id: queryId, batch: { ...file, date } })) }
    catch (error) { setError(String(error)); setPreview(undefined) }
    finally { setBusy(false) }
  }

  async function commit() {
    if (!file || !preview || !queryId) return
    setBusy(true)
    setError('')
    try {
      const run = await call<Run>('commit_bibliography_run', { id: queryId, batch: { ...file, date }, signature: preview.signature })
      setOutcome(`${run.counts.new} imported · ${run.counts.duplicate} duplicates · ${run.counts.skipped} skipped`)
      setPreview(undefined)
      setFile(undefined)
      setRuns(await call<Run[]>('bibliography_runs', { id: queryId }))
      await refresh()
    } catch (error) { setError(String(error)); setPreview(undefined) }
    finally { setBusy(false) }
  }

  return <section className="module-content bibtex-library">
    <header><h1>BibTeX imports</h1><button disabled={busy} onClick={back}><ArrowLeft /> Back to literature</button></header>
    {error && <p role="alert" className="warning">{error}</p>}
    {outcome && <p role="status">{outcome}</p>}
    <div className="library-actions">
      <label>Saved query<select value={queryId} disabled={busy} onChange={e => {
        setQueryId(e.target.value); setPreview(undefined); setOutcome('')
      }}><option value="" disabled>Choose a query</option>{queries.map(query => <option value={query.id} key={query.id}>{query.name} · {query.database}</option>)}</select></label>
      <button disabled={busy} onClick={() => setCreating(!creating)}><Plus /> New query</button>
    </div>
    {creating && <form className="bibtex-form" onSubmit={create}>
      <label>Query name<input required value={name} maxLength={120} onChange={e => setName(e.target.value)} /></label>
      <label>Database<input required value={database} maxLength={60} placeholder="Scopus, IEEE Xplore, Web of Science…" onChange={e => setDatabase(e.target.value)} /></label>
      <label>Search expression<textarea required rows={3} maxLength={16000} value={expression} onChange={e => setExpression(e.target.value)} /></label>
      <button className="primary" disabled={busy}>Save query</button>
    </form>}
    {query && <>
      <details><summary>Search expression</summary><pre>{query.expression}</pre></details>
      <form className="bibtex-form" onSubmit={review}>
        <label>Execution date<input required type="date" disabled={busy} value={date} onChange={e => { setDate(e.target.value); setPreview(undefined) }} /></label>
        <button type="button" disabled={busy} onClick={() => void pick()}><FileUp /> Choose BibTeX file</button>
        {file && <span>{file.filename}</span>}
        <button className="primary" disabled={!file || !date || busy}>Preview import</button>
      </form>
      {preview && <section className="bibtex-preview">
        <h2>{preview.alreadyImported ? 'This execution was already recorded' : preview.resumable ? 'Resume interrupted import' : 'Import preview'}</h2>
        <p>{preview.counts.new} new · {preview.counts.duplicate} duplicates · {preview.counts.skipped} skipped</p>
        <ResultRows rows={preview.rows} openPaper={openPaper} />
        {!preview.alreadyImported && <button className="primary" disabled={busy} onClick={() => void commit()}>
          {preview.resumable ? 'Resume import' : preview.counts.new ? `Import ${preview.counts.new} new articles` : 'Record execution'}
        </button>}
      </section>}
      <ImportChart runs={runs} />
      {!!runs.length && <section><h2>Execution history</h2>
        {[...runs].reverse().map(run => <details key={run.id} className="bibtex-run"><summary>{run.date} · {run.filename} · {run.complete ? `${run.counts.new} new, ${run.counts.duplicate} duplicates, ${run.counts.skipped} skipped` : 'Interrupted. Select the same file and date to resume.'}</summary>
          <ResultRows rows={run.rows} openPaper={openPaper} /></details>)}
      </section>}
    </>}
  </section>
}
