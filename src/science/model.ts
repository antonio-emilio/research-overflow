import type { Entity, Edge, Index } from '../graph/model'
export type Cell = { value: string; sources: string[]; note: string }
export type Column = { id: string; title: string; type: string; options: string[] }
export type Matrix = {
  id: string
  title: string
  columns: Column[]
  rows: string[]
  cells: Record<string, Cell>
}
export type Decision = {
  at: string
  paper: string
  stage: string
  value: string
  reason: string
  source: string
}
export type Batch = {
  id: string
  at: string
  provider: string
  query: string
  ids: string[]
  origin: string
  occurrences?: { external: string; paper: string }[]
}
export type Review = {
  id: string
  title: string
  protocol: string
  quality: string[]
  batches: Batch[]
  history: Decision[]
  matrix: string
}
export type Hit = {
  key: string
  title: string
  authors: string[]
  year: string
  doi: string
  venue: string
  abstract: string
  url: string
  refs: string[]
  citations?: number
}
export type Search = { id: string; provider: string; query: string; at: string; hits: Hit[] }
export type Science = {
  version: 1
  entities: Entity[]
  reviews: Review[]
  matrices: Matrix[]
  searches: Search[]
  audit: { at: string; action: string; id: string; detail: string }[]
}
export const fresh = (): Science => ({
  version: 1,
  entities: [],
  reviews: [],
  matrices: [],
  searches: [],
  audit: [],
})
export const uid = () => crypto.randomUUID()
export const now = () => new Date().toISOString()
export const templates: Record<string, string[]> = {
  General: ['Research question', 'Method', 'Findings', 'Limitations'],
  Engineering: ['Algorithm', 'Platform', 'Dataset', 'Metric', 'Baseline', 'Result'],
  Experimental: ['Population', 'Intervention', 'Control', 'Outcome', 'Uncertainty'],
  Systematic: ['Study design', 'Population', 'Eligibility', 'Outcome', 'Risk of bias'],
}
export function matrix(title: string, template: string): Matrix {
  return {
    title,
    id: uid(),
    columns: templates[template].map((title) => ({ title, id: uid(), type: 'Text', options: [] })),
    rows: [],
    cells: {},
  }
}
export function valid(c: Column, v: string) {
  if (!v) return true
  switch (c.type) {
    case 'Number':
      return !!v.trim() && Number.isFinite(Number(v))
    case 'Choice':
      return c.options.includes(v)
    case 'Boolean':
      return ['Yes', 'No'].includes(v)
    case 'Date':
      return (
        /^\d{4}-\d\d-\d\d$/.test(v) &&
        Number.isFinite(Date.parse(v)) &&
        new Date(v).toISOString().startsWith(v)
      )
    default:
      return true
  }
}
export function records(r: Review) {
  return [...new Set(r.batches.flatMap((b) => b.ids))]
}
export function latest(r: Review, p: string, stage: string) {
  for (let i = r.history.length - 1; i >= 0; i--) {
    const d = r.history[i]
    if (d.paper === p && d.stage === stage) return d
  }
}
export function decide(r: Review, d: Decision) {
  if (
    (d.stage === 'Screen' && !['Retrieve', 'Remove', 'Duplicate', 'Exclude', 'Unsure'].includes(d.value)) ||
    (d.stage === 'Full text' && !['Include', 'Exclude', 'Not retrieved', 'Unsure'].includes(d.value))
  )
    throw Error('Invalid decision')
  if (!records(r).includes(d.paper)) throw Error('Unknown record')
  const title = latest(r, d.paper, 'Screen')?.value
  if (d.stage === 'Full text' && title !== 'Retrieve') throw Error('Screen this record first')
  if (d.stage === 'Screen' && latest(r, d.paper, 'Full text'))
    throw Error('Full text assessment already started')
  if (['Exclude', 'Not retrieved', 'Remove', 'Duplicate'].includes(d.value) && !d.reason.trim())
    throw Error('A reason is required')
  if (
    d.value === 'Duplicate' &&
    (!records(r).includes(d.reason) ||
      d.reason === d.paper ||
      latest(r, d.reason, 'Screen')?.value === 'Duplicate' ||
      records(r).some((p) => latest(r, p, 'Screen')?.reason === d.paper))
  )
    throw Error('Select a distinct retained report ID')
  if (d.stage.startsWith('Quality') && latest(r, d.paper, 'Full text')?.value !== 'Include')
    throw Error('Include this report first')
  r.history.push(d)
}
export function flow(r: Review) {
  const events = new Map(r.history.map((d) => [JSON.stringify([d.paper, d.stage]), d]))
  const latest = (_: Review, p: string, stage: string) => events.get(JSON.stringify([p, stage]))
  const ids = records(r),
    total = r.batches.reduce((n, b) => n + b.ids.length, 0)
  const screen = (v: string) => ids.filter((p) => latest(r, p, 'Screen')?.value === v)
  const sought = screen('Retrieve')
  const full = (v: string) => sought.filter((p) => latest(r, p, 'Full text')?.value === v)
  const included = full('Include'),
    excluded = full('Exclude'),
    missing = full('Not retrieved')
  const reasons = new Map<string, number>()
  for (const p of excluded) {
    const why = latest(r, p, 'Full text')!.reason
    reasons.set(why, (reasons.get(why) || 0) + 1)
  }
  const screened = screen('Exclude').length + sought.length + screen('Unsure').length
  const groups = included.map((p) => latest(r, p, 'Study')?.value.trim())
  return {
    included,
    counts: {
      Identified: total,
      Duplicates: total - ids.length + screen('Duplicate').length,
      'Removed before screening': screen('Remove').length,
      Screened: screened,
      'Screening exclusions': screen('Exclude').length,
      'Reports sought': sought.length,
      'Not retrieved': missing.length,
      'Reports assessed': included.length + excluded.length + full('Unsure').length,
      'Full text exclusions': excluded.length,
      'Included reports': included.length,
      'Distinct studies': groups.every(Boolean) ? new Set(groups).size : 'Assign study IDs',
      Pending:
        ids.length -
        screen('Remove').length -
        screen('Duplicate').length -
        screen('Exclude').length -
        included.length -
        excluded.length -
        missing.length,
    },
    reasons: [...reasons],
  }
}
const inverse = new Set(['derived_from', 'based_on', 'uses', 'cites', 'depends_on', 'part_of', 'references'])
export function trace(index: Index, id: string, up: boolean) {
  const seen = new Set([id]),
    out: { id: string; depth: number; edge: Edge }[] = [],
    queue = [{ id, depth: 0 }]
  for (const item of queue)
    for (const edge of index.adj.get(item.id) || []) {
      if (edge.undirected) continue
      const reverse = up !== inverse.has(edge.type)
      if ((reverse ? edge.target : edge.source) !== item.id) continue
      const next = reverse ? edge.source : edge.target
      if (!seen.has(next)) {
        seen.add(next)
        const n = { id: next, depth: item.depth + 1, edge }
        out.push(n)
        queue.push(n)
      }
    }
  return out
}
export function normalizeCrossref(data: any): Hit[] {
  const m = data?.message
  if (!Array.isArray(m?.items) && !m?.DOI) throw Error('Unexpected Crossref response')
  return (m.items || [m])
    .filter((x: any) => typeof x?.title?.[0] === 'string' && typeof x.DOI === 'string')
    .map((x: any) => ({
      key: x.DOI,
      title: x.title[0],
      authors: (x.author || []).map((a: any) => [a.given, a.family || a.name].filter(Boolean).join(' ')),
      doi: x.DOI,
      year: String(x.issued?.['date-parts']?.[0]?.[0] || ''),
      abstract: String(x.abstract || '').replace(/<[^>]*>/g, ''),
      venue: String(x['container-title']?.[0] || ''),
      url: 'https://doi.org/' + x.DOI,
      refs: (x.reference || []).map((a: any) => a.DOI).filter((v: unknown) => typeof v === 'string'),
      citations: Number.isInteger(x['is-referenced-by-count']) ? x['is-referenced-by-count'] : undefined,
    }))
}
export function bib(h: Hit, key = uid().replaceAll('-', '')) {
  const fields = {
    title: h.title,
    author: h.authors.join(' and '),
    year: h.year,
    doi: h.doi,
    journal: h.venue,
    abstract: h.abstract,
    url: h.url,
  }
  return (
    '@misc{' +
    key +
    ',\n' +
    Object.entries(fields)
      .filter(([, v]) => v)
      .map(([k, v]) => k + '={' + v.replace(/[{}\\\x00-\x1f]/g, ' ') + '}')
      .join(',\n') +
    '}'
  )
}

export function tex(text: string) {
  return text
    .replace(
      /[\\&%$#_{}~^]/g,
      (c) =>
        ({ '\\': '\\textbackslash{}', '~': '\\textasciitilde{}', '^': '\\textasciicircum{}' })[c] || '\\' + c,
    )
    .replace(/\s+/g, ' ')
}
export function matrixRows(m: Matrix, papers: { id: string; title: string }[]) {
  return [
    ['Paper', ...m.columns.map((c) => c.title)],
    ...m.rows.map((p) => [
      papers.find((item) => item.id === p)?.title || 'Missing ' + p,
      ...m.columns.map((c) => m.cells[p + '/' + c.id]?.value || ''),
    ]),
  ]
}
export function tableTex(rows: string[][]) {
  const width = (0.78 / rows[0].length).toFixed(3)
  return [
    '\\begin{tabular}{@{}' + ('p{' + width + '\\linewidth}').repeat(rows[0].length) + '@{}}',
    ...rows.map((row) => row.map(tex).join(' & ') + ' \\\\'),
    '\\end{tabular}',
  ].join('\n')
}
export function flowTex(r: Review) {
  return [
    '\\begin{figure}[ht]',
    '\\centering',
    ...Object.entries(flow(r).counts).map(
      ([name, value]) => '\\fbox{' + tex(name + ' · ' + value) + '}\\par',
    ),
    '\\caption{Review counts adapted from PRISMA 2020 (Page et al., CC BY 4.0).}',
    '\\end{figure}',
  ].join('\n')
}

export function similarity(a: string, b: string) {
  const words = (s: string) =>
    new Set(
      s
        .toLowerCase()
        .normalize('NFKC')
        .split(/[^\p{L}\p{N}]+/u)
        .filter(Boolean),
    )
  const x = words(a),
    y = words(b)
  return (2 * [...x].filter((t) => y.has(t)).length) / Math.max(1, x.size + y.size)
}
