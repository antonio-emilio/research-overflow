import { useState, useEffect, useRef } from 'react'
import { call, localDay } from '../api'
import { type Shared, options } from './Studio'
import { type Batch, type Hit, type Search, normalizeCrossref, bib, uid, now } from './model'
function atom(raw: string): Hit[] {
  if (/<!DOCTYPE/i.test(raw)) throw Error('Invalid feed')
  const doc = new DOMParser().parseFromString(raw, 'application/xml')
  if (doc.documentElement.localName !== 'feed') throw Error('Unexpected arXiv response')
  return Array.from(doc.getElementsByTagNameNS('*', 'entry'), (entry) => {
    const get = (name: string) => entry.getElementsByTagNameNS('*', name)[0]?.textContent?.trim() || ''
    const url = get('id')
    if (!/^https?:\/\/arxiv.org\/abs\/[a-zA-Z0-9./-]+$/.test(url) || get('title') === 'Error')
      throw Error('Invalid arXiv result or expression')
    return {
      key: url,
      title: get('title'),
      authors: Array.from(entry.getElementsByTagNameNS('*', 'name'), (n) => n.textContent || ''),
      year: get('published').slice(0, 4),
      abstract: get('summary'),
      doi: get('doi'),
      venue: '',
      refs: [],
      url,
    }
  })
}
export default function Discovery({
  papers,
  data,
  edit,
  refresh,
  fail,
  batch,
  read,
}: Shared & { refresh: () => Promise<void>; batch?: (b: Batch) => Promise<boolean> }) {
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])
  const [online, enable] = useState(false),
    [provider, select] = useState('Crossref'),
    [query, set] = useState(''),
    [sid, view] = useState(''),
    [busy, wait] = useState(false),
    [selected, check] = useState<string[]>([]),
    [filter, search] = useState('')
  const s = data.searches.find((x) => x.id === sid) || data.searches[0]
  const previous = data.searches.find(
    (x) => s && x.at < s.at && x.provider === s.provider && x.query === s.query,
  )
  async function run(fn: () => Promise<void>) {
    wait(true)
    try {
      await fn()
    } catch (e) {
      fail(e)
    } finally {
      wait(false)
    }
  }
  async function discover() {
    const raw = await call<string>('discover', { provider, query })
    if (!alive.current) return
    const hits = provider === 'arXiv' ? atom(raw) : normalizeCrossref(JSON.parse(raw))
    if (hits.some((h) => !h.title.trim() || !h.key || !h.authors.every((a) => typeof a === 'string')))
      throw Error('Incomplete provider response')
    const item: Search = { id: uid(), provider, query, hits, at: now() }
    if (await edit(item.id, 'Save search', (x) => x.searches.unshift(item))) {
      view(item.id)
      check([])
      search('')
    }
  }
  async function ingest(review: boolean) {
    const items = s.hits.filter((h) => selected.includes(h.key))
    const q = await call<{ id: string }>('create_bibliography_query', {
      name: s.provider + ' ' + s.at,
      database: s.provider === 'arXiv' ? s.provider : 'Crossref · ' + s.provider,
      expression: s.query,
    })
    const keys = items.map(() => uid().replaceAll('-', ''))
    const file = {
      filename: 'discovery.bib',
      date: localDay(),
      contents: items.map((h, i) => bib(h, keys[i])).join('\n\n'),
    }
    const args = { id: q.id, batch: file }
    const preview = await call<{
      signature: string
      counts: { new: number; duplicate: number; skipped: number }
    }>('preview_bibliography_run', args)
    const c = preview.counts
    if (c.skipped) throw Error('Unparseable entries. Try importing individually.')
    if (
      !alive.current ||
      !confirm(c.new + ' new · ' + c.duplicate + ' matches. Import and reuse matching IDs?')
    )
      return
    const result = await call<{ id: string; rows: { matchedId: string | null; key: string }[] }>(
      'commit_bibliography_run',
      { ...args, signature: preview.signature },
    )
    if (!alive.current) return
    if (review && batch)
      await batch({
        id: q.id + '/' + result.id,
        at: s.at,
        provider: s.provider === 'arXiv' ? s.provider : 'Crossref · ' + s.provider,
        query: s.query,
        origin: s.id,
        occurrences: result.rows.flatMap((x) =>
          x.matchedId ? [{ external: items[keys.indexOf(x.key)]?.key || x.key, paper: x.matchedId }] : [],
        ),
        ids: result.rows.flatMap((x) => (x.matchedId ? [x.matchedId] : [])),
      })
    check([])
    await refresh()
  }
  return (
    <>
      <h2>Literature discovery</h2>
      <p>
        Online search sends your expression to Crossref (including Title, Author, Venue and DOI) or arXiv,
        which can see your IP. Searches and results are saved in the workspace and may enter Git history.
      </p>
      <label>
        <input type="checkbox" checked={online} disabled={busy} onChange={(e) => enable(e.target.checked)} />{' '}
        Enable online searches for this session
      </label>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          void run(discover)
        }}
      >
        <select value={provider} onChange={(e) => select(e.target.value)}>
          {options(['Crossref', 'Title', 'Author', 'Venue', 'DOI', 'arXiv'])}
        </select>
        <input
          required
          maxLength={1000}
          value={query}
          onChange={(e) => set(e.target.value)}
          placeholder={provider === 'arXiv' ? 'all:graph AND cat:cs.AI' : 'Search expression'}
        />
        <button disabled={!online || busy}>{busy ? 'Working…' : 'Search and save'}</button>
      </form>
      {s ? (
        <>
          <select
            value={s.id}
            onChange={(e) => {
              const t = data.searches.find((x) => x.id === e.target.value)!
              select(t.provider)
              set(t.query)
              view(t.id)
              check([])
              search('')
            }}
          >
            {data.searches.map((x) => (
              <option key={x.id} value={x.id}>
                {x.at} · {x.provider} · {x.query}
              </option>
            ))}
          </select>
          <button
            onClick={() => {
              set(s.query)
              select(s.provider)
            }}
          >
            Reuse expression
          </button>
          <p>
            Saved results · {s.hits.length} · {s.query}
          </p>
          <input
            placeholder="Filter author, year or title"
            onChange={(e) => search(e.target.value.toLowerCase())}
            value={filter}
          />
          <button disabled={!selected.length || busy} onClick={() => run(() => ingest(false))}>
            Import {selected.length} to library
          </button>
          {batch && (
            <button disabled={!selected.length || busy} onClick={() => run(() => ingest(true))}>
              Import into active review
            </button>
          )}
          {s.hits
            .filter((h) => (h.title + h.authors.join() + h.year).toLowerCase().includes(filter))
            .map((h) => {
              const member = papers.find(
                (p) =>
                  (h.doi && p.doi.toLowerCase() === h.doi.toLowerCase()) ||
                  (p.bibliographic.url === h.url && h.url),
              )
              const terms = new Set(
                h.title
                  .toLowerCase()
                  .split(/\W+/)
                  .filter((x) => x.length > 4),
              )
              return (
                <article key={h.key}>
                  <label>
                    <input
                      type="checkbox"
                      checked={selected.includes(h.key)}
                      onChange={(e) =>
                        check(e.target.checked ? [...selected, h.key] : selected.filter((k) => k !== h.key))
                      }
                    />
                    <strong>{h.title}</strong>
                  </label>
                  {member && <button onClick={() => read(member)}>In library</button>}
                  {previous && !previous.hits.some((t) => t.key === h.key) && ' New since last search'}
                  <p>
                    {s.provider === 'arXiv' ? 'arXiv preprint · ' : ''}
                    {h.authors.join(', ')} · {h.year} · {h.venue} · {h.key}{' '}
                    {h.citations !== undefined && ' · Citations ' + h.citations}
                  </p>
                  <details>
                    <summary>Abstract, deposited references and local matches</summary>
                    <p>{h.abstract || 'No abstract available'}</p>
                    {h.refs.map((ref, i) => (
                      <button
                        key={i}
                        onClick={() => {
                          select('DOI')
                          set(ref)
                        }}
                      >
                        Use DOI · {ref}
                      </button>
                    ))}
                    {papers
                      .filter((p) => p.id !== member?.id)
                      .map((p) => ({
                        p,
                        words: [...terms].filter((t) => p.title.toLowerCase().split(/\W+/).includes(t)),
                      }))
                      .filter((x) => x.words.length >= 2)
                      .slice(0, 8)
                      .map(({ p, words }) => (
                        <button key={p.id} onClick={() => read(p)}>
                          {p.title} · shared terms {words.join(', ')}
                        </button>
                      ))}
                  </details>
                </article>
              )
            })}
        </>
      ) : (
        <p>No saved searches. Search online or import a BibTeX file through Literature.</p>
      )}
    </>
  )
}
