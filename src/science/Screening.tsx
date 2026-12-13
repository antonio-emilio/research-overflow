import { useState } from 'react'
import { call } from '../api'
import { exportText } from '../planning/io'
import { type Shared, fields, options } from './Studio'
import { type Review, type Batch, records, decide, flow, latest, now, uid } from './model'
import { diagram, exportDiagram } from './flow'
import { similarity } from './model'
export default function Screening({
  r,
  batch,
  extract,
  edit,
  read,
  index,
  papers,
  fail,
  data,
  visit,
  refresh,
}: Shared & {
  refresh: () => Promise<void>
  r: Review
  batch: (b: Batch) => Promise<boolean>
  extract: () => void
}) {
  const [threshold, adjust] = useState(0.65)
  const [focus, set] = useState(''),
    [filter, search] = useState(''),
    [runs, list] = useState<Batch[]>([])
  const ids = records(r),
    id = focus || ids[0],
    p = papers.find((x) => x.id === id)
  const { counts, reasons, included } = flow(r)
  const byId = new Map(papers.map((p) => [p.id, p]))
  const extracted = data.matrices.find((x) => x.id === r.matrix)
  const filled = included.filter((id) =>
    extracted?.columns.some((c) => extracted.cells[id + '/' + c.id]?.value),
  )
  const assessed = included.filter(
    (id) => r.quality.length && r.quality.every((q) => latest(r, id, 'Quality · ' + q)),
  )
  const status = (p: string) => latest(r, p, 'Full text')?.value || latest(r, p, 'Screen')?.value || 'Pending'
  async function load() {
    const out: Batch[] = []
    for (const q of await call<{ id: string; database: string; expression: string }[]>(
      'bibliography_queries',
    )) {
      for (const b of await call<
        { date: string; id: string; complete: boolean; rows: { matchedId: string | null; key: string }[] }[]
      >('bibliography_runs', { id: q.id })) {
        if (b.complete)
          out.push({
            id: q.id + '/' + b.id,
            query: q.expression,
            at: b.date,
            origin: q.id,
            provider: q.database,
            occurrences: b.rows.flatMap((x) =>
              x.matchedId ? [{ external: x.key, paper: x.matchedId }] : [],
            ),
            ids: b.rows.flatMap((x) => (x.matchedId ? [x.matchedId] : [])),
          })
      }
    }
    list(out)
    if (!out.length) fail('Import BibTeX through Literature first.')
  }
  async function fill(from: string) {
    const [item, revision] = await call<[import('../api').Paper, string]>('paper_document', { id })
    const source = papers.find((x) => x.id === from)!
    if (item.doi && source.doi && item.doi.toLowerCase() !== source.doi.toLowerCase())
      throw Error('Different DOIs. Check for distinct versions.')
    const changed: string[] = []
    for (const field of [
      'venue',
      'publisher',
      'volume',
      'issue',
      'pages',
      'abstract_text',
      'language',
      'publication_date',
    ] as const) {
      if (!item.bibliographic[field] && source.bibliographic[field]) {
        item.bibliographic[field] = source.bibliographic[field]
        changed.push(field)
      }
    }
    if (!changed.length) throw Error('No missing fields to fill.')
    if (!confirm('Copy missing fields to ' + item.title + '? ' + changed.join(', '))) return
    item.notes += '\nMetadata copied from ' + source.id + ' · ' + changed.join(', ') + ' · ' + now()
    await call('save_paper', { paper: item, revision })
    await refresh()
  }
  const candidates = p
    ? papers
        .filter((other) => other.id !== p.id && ids.includes(other.id))
        .map((other) => ({
          other,
          score: similarity(p.title, other.title),
          exact: p.doi && p.doi.toLowerCase() === other.doi.toLowerCase(),
        }))
        .filter((c) => c.exact || c.score >= threshold)
    : []
  const stages: Record<string, string[]> = {
    Screen: ['Retrieve', 'Exclude', 'Unsure', 'Remove', 'Duplicate'],
    'Full text': ['Include', 'Exclude', 'Not retrieved', 'Unsure'],
    Study: [],
  }
  for (const q of r.quality) stages['Quality · ' + q] = ['Yes', 'Partial', 'No', 'Unclear', 'Not applicable']
  return (
    <>
      <h2>{r.title}</h2>
      <p>
        {counts.Identified} records · {ids.length} library papers ·{' '}
        {ids.filter((id) => byId.get(id)?.checksum).length} PDFs · {counts.Pending} pending
      </p>
      <p>
        {included.length} included reports · {assessed.length} quality assessments complete · {filled.length}{' '}
        with extracted values
      </p>
      {extracted?.rows.some((x) => !included.includes(x)) && (
        <p role="alert">
          The matrix contains papers outside the current inclusion list. Check the rows before synthesis.
        </p>
      )}
      <details>
        <summary>Protocol and quality criteria</summary>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const v = fields(e.currentTarget)
            void edit(
              r.id,
              'Protocol',
              (s) => {
                const item = s.reviews.find((x) => x.id === r.id)!
                item.protocol = v.protocol
                item.quality = [
                  ...new Set(
                    v.quality
                      .split('\n')
                      .map((x) => x.trim())
                      .filter(Boolean),
                  ),
                ]
              },
              JSON.stringify(v),
            )
          }}
        >
          <textarea
            name="protocol"
            defaultValue={r.protocol}
            placeholder="Questions, sources, strategies, eligibility rules, scoring and synthesis plan"
          />
          <textarea
            name="quality"
            defaultValue={r.quality.join('\n')}
            placeholder="One quality question per line"
          />
          <button>Save protocol revision</button>
        </form>
      </details>
      <select
        value=""
        onChange={(e) => {
          if (e.target.value)
            void batch({
              id: uid(),
              at: now(),
              query: 'Manual selection',
              provider: 'Library',
              origin: 'library',
              ids: [e.target.value],
            })
        }}
      >
        <option value="">Add record</option>
        {papers.map((p) => (
          <option key={p.id} value={p.id}>
            {p.title}
          </option>
        ))}
      </select>
      <button onClick={() => load().catch(fail)}>Find BibTeX batches</button>
      {runs.map((b) => (
        <button key={b.id} onClick={() => batch(b)}>
          Add {b.provider} · {b.at} · {b.query} ({b.ids.length})
        </button>
      ))}
      <button
        onClick={() =>
          exportText(
            'json',
            JSON.stringify(
              {
                review: r,
                counts,
                reasons,
                protocolHistory: data.audit.filter((a) => a.id === r.id),
                matrix: data.matrices.find((x) => x.id === r.matrix),
                searches: data.searches.filter((s) => r.batches.some((b) => b.origin === s.id)),
                papers: papers
                  .filter((x) => ids.includes(x.id))
                  .map(({ id, title, doi, authors, year }) => ({ id, title, doi, authors, year })),
              },
              null,
              2,
            ),
          ).catch(fail)
        }
      >
        Review report · JSON
      </button>
      <details>
        <summary>
          PRISMA 2020 · {counts.Identified} records · {included.length} included reports · {counts.Pending}{' '}
          pending
        </summary>
        {r.batches.map((b) => (
          <p key={b.id}>
            {b.provider} · {b.at} · {b.query} · {b.ids.length}
          </p>
        ))}
        <img
          width="500"
          style={{ maxWidth: '100%' }}
          alt={JSON.stringify(counts)}
          src={'data:image/svg+xml,' + encodeURIComponent(diagram(r))}
        />
        {reasons.map(([why, n]) => (
          <p key={why}>
            {why} · {n}
          </p>
        ))}
        <div>
          {['svg', 'png', 'pdf'].map((ext) => (
            <button key={ext} onClick={() => exportDiagram(r, ext).catch(fail)}>
              Export {ext.toUpperCase()}
            </button>
          ))}
        </div>
      </details>
      <button
        onClick={async () => {
          if (
            await edit(r.id, 'Extract included reports', (s) => {
              const m = s.matrices.find((x) => x.id === r.matrix)!
              m.rows = [...new Set([...m.rows, ...included])]
            })
          )
            extract()
        }}
      >
        Open extraction matrix · add included reports
      </button>
      {!ids.length ? (
        <p>Add library records, import a search batch or use Discovery.</p>
      ) : (
        <div className="pair">
          <div>
            <input
              placeholder="Filter title, ID or status"
              onChange={(e) => search(e.target.value.toLowerCase())}
            />
            {ids.map((x) => {
              const t = papers.find((p) => p.id === x)?.title || 'Missing ' + x
              return (
                (t + x + status(x)).toLowerCase().includes(filter) && (
                  <div key={x}>
                    <button aria-pressed={x === id} onClick={() => set(x)}>
                      {status(x)} · {t}
                    </button>
                  </div>
                )
              )
            })}
          </div>
          {p && (
            <article key={id}>
              <small>{p.id}</small>
              <h3>{p.title}</h3>
              <p>
                {p.authors.join(', ')} · {p.year}
              </p>
              <p>{p.bibliographic.abstract_text || 'Abstract unavailable'}</p>
              <button onClick={() => read(p)}>{p.checksum ? 'Read PDF' : 'Attach PDF / metadata'}</button>
              <details>
                <summary>{candidates.length} possible matches · compare before screening</summary>
                <label>
                  Title overlap {Math.round(threshold * 100)}%
                  <input
                    type="range"
                    min="0.1"
                    max="1"
                    step="0.05"
                    value={threshold}
                    onChange={(e) => adjust(+e.target.value)}
                  />
                </label>
                <p>
                  {p.doi} · {p.bibliographic.venue}
                </p>
                {candidates.map(({ other, exact, score }) => (
                  <article key={other.id}>
                    <strong>
                      {exact
                        ? 'Same DOI'
                        : other.doi && p.doi
                          ? 'Possible related version'
                          : 'Possible duplicate'}{' '}
                      · {Math.round(score * 100)}%
                    </strong>
                    <p>
                      {other.title} · {other.authors.join(', ')} · {other.year} · {other.doi} ·{' '}
                      {other.bibliographic.venue}
                    </p>
                    <button onClick={() => read(other)}>Inspect other record</button>
                    <button onClick={() => fill(other.id).catch(fail)}>Fill missing metadata here</button>
                    {!latest(r, id, 'Full text') && (
                      <button
                        onClick={() =>
                          edit(
                            r.id,
                            'Resolve duplicate',
                            (s) =>
                              decide(s.reviews.find((x) => x.id === r.id)!, {
                                stage: 'Screen',
                                paper: id,
                                value: 'Duplicate',
                                reason: other.id,
                                at: now(),
                                source: '',
                              }),
                            id,
                          )
                        }
                      >
                        Keep other · mark this duplicate
                      </button>
                    )}
                    <button
                      onClick={() =>
                        edit(
                          r.id,
                          'Separate records',
                          (s) =>
                            decide(s.reviews.find((x) => x.id === r.id)!, {
                              stage: 'Comparison',
                              paper: id,
                              value: 'Distinct',
                              reason: other.id,
                              at: now(),
                              source: '',
                            }),
                          id,
                        )
                      }
                    >
                      Record as distinct
                    </button>
                  </article>
                ))}
              </details>
              {Object.entries(stages).map(([stage, values]) => {
                if (
                  (stage === 'Full text' && latest(r, id, 'Screen')?.value !== 'Retrieve') ||
                  (stage === 'Screen' && latest(r, id, 'Full text')) ||
                  (stage !== 'Screen' && stage !== 'Full text' && !included.includes(id))
                )
                  return null
                return (
                  <form
                    key={stage}
                    onSubmit={(e) => {
                      e.preventDefault()
                      const v = fields(e.currentTarget)
                      void edit(
                        r.id,
                        stage,
                        (s) =>
                          decide(s.reviews.find((x) => x.id === r.id)!, {
                            stage,
                            paper: id,
                            value: v.value,
                            reason: v.reason,
                            source: v.source,
                            at: now(),
                          }),
                        id,
                      )
                    }}
                  >
                    <strong>
                      {stage} · {latest(r, id, stage)?.value}
                    </strong>
                    {values.length ? (
                      <select required name="value">
                        <option value="">Decision</option>
                        {options(values)}
                      </select>
                    ) : (
                      <input required name="value" placeholder="Shared study ID" />
                    )}
                    <input name="reason" placeholder="Reason or retained ID for duplicate" />
                    <select name="source">
                      <option value="">Optional evidence</option>
                      {[...index.nodes.values()]
                        .filter((x) => x.parent === id || x.type === 'evidence')
                        .map((n) => (
                          <option value={n.id} key={n.id}>
                            {n.title}
                          </option>
                        ))}
                    </select>
                    <button>Record</button>
                  </form>
                )
              })}
              {r.history
                .filter((x) => x.paper === id)
                .map((d) => (
                  <p key={d.at}>
                    {d.at} · {d.stage} · {d.value} · {d.reason}{' '}
                    {d.source && <button onClick={() => visit(d.source)}>Evidence</button>}
                  </p>
                ))}
            </article>
          )}
        </div>
      )}
    </>
  )
}
