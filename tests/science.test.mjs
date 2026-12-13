import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { build, extract, empty } from '../src/graph/model.ts'
import {
  fresh,
  matrix,
  valid,
  decide,
  flow,
  trace,
  normalizeCrossref,
  bib,
  tableTex,
  matrixRows,
  flowTex,
} from '../src/science/model.ts'
const demo = () => JSON.parse(readFileSync('examples/demo-workspace/knowledge/graph.json'))
test('legacy graph, snapshot round trip, annotation traversal and source loss', () => {
  assert.equal(build([], empty).nodes.size, 0)
  const g = demo(),
    m = g.science.matrices[0],
    path = 'literature/papers/' + m.rows[0] + '/annotations.json'
  const annotation = extract({
    path,
    text: readFileSync('examples/demo-workspace/' + path, 'utf8'),
    modified: 0,
  })
  const id = annotation[0].node.id
  const before = build(annotation, g)
  assert.equal(before.nodes.get(id).meta.page, '1')
  assert.ok(trace(before, m.id, true).some((x) => x.id === id))
  assert.ok(trace(before, id, false).some((x) => x.id === m.id))
  assert.ok(build([], g).issues.some((i) => i.message.includes(id)))
  const hyp = g.science.entities.find((x) => x.type === 'hypothesis')
  assert.ok(trace(before, hyp.id, true).some((x) => x.id === id))
  g.edges = g.edges.filter((e) => e.source !== id)
  assert.ok(!trace(build(annotation, g), hyp.id, true).some((x) => x.id === id))
})
test('records, reports, grouped studies and decision revisions', () => {
  const r = demo().science.reviews[0],
    [a, b] = r.batches[0].ids
  r.batches.push({ ...r.batches[0], id: 'other', ids: [a] })
  const d = (stage, value, reason = '') =>
    decide(r, { paper: b, stage, value, reason, source: '', at: new Date().toISOString() })
  assert.throws(() => d('Full text', 'Include'))
  assert.throws(() => d('Screen', 'Exclude'))
  d('Screen', 'Retrieve')
  d('Full text', 'Exclude', 'Population')
  assert.deepEqual(flow(r).reasons, [['Population', 1]])
  d('Full text', 'Include')
  d('Quality · control', 'Yes')
  assert.equal(flow(r).counts['Distinct studies'], 'Assign study IDs')
  d('Study', 'A')
  const { counts, reasons } = flow(r)
  assert.deepEqual(reasons, [])
  assert.deepEqual(
    [
      counts.Identified,
      counts.Duplicates,
      counts['Included reports'],
      counts['Distinct studies'],
      counts.Pending,
    ],
    [3, 1, 2, 1, 0],
  )
  assert.equal(r.history.length, 8)
  assert.match(flowTex(r), /Included reports · 2/)
})
test('discovery fixtures, offline snapshot and safe manuscript export', () => {
  const [hit] = normalizeCrossref({
    message: {
      items: [{ title: ['Fixture & test'], DOI: '10.example/mock', reference: [{ DOI: '10.example/ref' }] }],
    },
  })
  assert.deepEqual(hit.refs, ['10.example/ref'])
  assert.equal(hit.year, '')
  assert.match(bib(hit), /title=\{Fixture & test\}/)
  assert.throws(() => normalizeCrossref({ error: 'offline' }))
  const s = fresh()
  s.searches.push({ hits: [hit] })
  assert.deepEqual(JSON.parse(JSON.stringify(s)).searches[0].hits[0].title, hit.title)
  const m = matrix('Fixture', 'General')
  assert.ok(!valid({ type: 'Date' }, '2026-02-30'))
  assert.ok(!valid({ type: 'Choice', options: ['A'] }, 'B'))
  assert.ok(!valid({ type: 'Number' }, 'Infinity'))
  m.rows.push('p')
  m.cells['p/' + m.columns[0].id] = { value: '50%', sources: [] }
  assert.ok(tableTex(matrixRows(m, [{ id: 'p', title: hit.title }])).includes('50\\%'))
})

test('duplicate exclusions, reversals, not retrieved and incomplete screening', () => {
  const review = demo().science.reviews[0]
  const [keep, paper] = review.batches[0].ids
  const record = (stage, value, reason = '') =>
    decide(review, { paper, stage, value, reason, at: 'fixture', source: '' })
  assert.throws(() => record('Screen', 'Duplicate', paper))
  assert.throws(() => record('Quality · control', 'Yes'))
  record('Screen', 'Duplicate', keep)
  assert.equal(flow(review).counts.Duplicates, 1)
  record('Screen', 'Unsure')
  assert.equal(flow(review).counts.Pending, 1)
  record('Screen', 'Retrieve')
  record('Full text', 'Not retrieved', 'Unavailable')
  const { counts } = flow(review)
  assert.equal(counts.Duplicates, 0)
  assert.equal(counts['Reports assessed'], 1)
  assert.equal(counts['Not retrieved'], 1)
  assert.equal(counts.Pending, 0)
})

test('upstream and downstream exploration terminates on cycles', () => {
  const g = demo()
  const [a, b] = g.science.entities
  g.edges = [a, b].map((x, i) => ({
    id: String(i),
    source: x.id,
    target: i ? a.id : b.id,
    type: 'supports',
    origin: 'manual',
  }))
  for (const up of [true, false])
    assert.deepEqual(
      trace(build([], g), a.id, up).map((n) => n.id),
      [b.id],
    )
})
