import test from 'node:test'
import assert from 'node:assert/strict'
import { build, empty, extract, paths } from '../src/graph/model.ts'
const doc = (path, text) => extract({ path, text, modified: 0, stamp: '1' })
test('stable IDs, project manifests, annotations, Markdown and cyclic paths', () => {
  const records = [
    ...doc('projects/demo/project.yaml', 'id: proj\ntitle: Demo'),
    ...doc('projects/demo/README.md', '---\nid: proj\ntitle: Demo\n---\n[[algorithm]]'),
    ...doc('projects/demo/files/test.py'),
    ...doc('knowledge/renamed.md', '---\nid: algorithm\ntype: concept\naliases: [NTT]\n---\n[@key]'),
    ...doc('literature/papers/art/paper.yaml', 'id: art\ntitle: Article\ncitation_key: key'),
    ...doc(
      'literature/papers/art/annotations.json',
      JSON.stringify([{ id: 'mark', paperId: 'art', kind: 'quotation', page: 1, text: 'Quote' }]),
    ),
    ...doc('knowledge/other.md', '[[NTT]] [Demo](../projects/demo/README.md) [[unknown]] `[[not-a-link]]`'),
  ]
  const graph = build(records, {
    ...empty,
    edges: [{ id: 'manual', source: 'art', target: 'algorithm', type: 'describes', origin: 'manual' }],
  })
  assert.equal(graph.issues.length, 1)
  assert.equal(graph.nodes.size, 6)
  assert.equal(graph.adj.get('proj').length, 3)
  assert.equal(graph.edges.filter((e) => e.type === 'cites').length, 1)
  assert.equal(paths(graph, 'mark', 'projects/demo/files/test.py', 3).length, 0)
  assert.equal(paths(graph, 'mark', 'projects/demo/files/test.py', 4)[0].length, 4)
})
test('ambiguous references remain unresolved and merges redirect manual and derived links', () => {
  const records = ['one', 'two'].flatMap((id) =>
    doc('knowledge/' + id + '.md', '---\nid: ' + id + '\ntitle: Same\n---\n'),
  )
  records.push(...doc('knowledge/link.md', '[[Same]] [[one]]'))
  assert.equal(build(records, empty).issues.length, 1)
  const merged = build(records, {
    ...empty,
    redirects: { one: 'two' },
    edges: [{ source: 'one', target: 'knowledge/link.md', origin: 'manual', type: 'explains', id: 'abc' }],
  })
  assert.equal(merged.nodes.size, 2)
  assert.equal(merged.edges.length, 2)
  assert.equal(merged.issues.length, 0)
})
test('large synthetic workspace', { skip: !process.env.GRAPH_BENCH }, () => {
  const start = performance.now()
  const records = []
  for (const [type, total] of Object.entries({
    paper: 1000,
    note: 5000,
    concept: 2000,
    annotation: 3000,
    experiment: 300,
    project: 100,
  })) {
    for (let i = 0; i < total; i++) {
      const id = type + '-' + i
      records.push(
        ...doc(
          'knowledge/' + id + '.md',
          '---\nid: ' +
            id +
            '\ntype: ' +
            type +
            '\n---\n[[paper-' +
            (i % 1000) +
            ']] [[concept-' +
            (i % 2000) +
            ']] [[note-' +
            (i % 5000) +
            ']]',
        ),
      )
    }
  }
  const extracted = performance.now()
  const graph = build(records, empty)
  const indexed = performance.now()
  assert.equal(graph.nodes.size, 11400)
  assert.equal(graph.issues.length, 0)
  console.log({
    nodes: graph.nodes.size,
    edges: graph.edges.length,
    parseMs: extracted - start,
    indexMs: indexed - extracted,
  })
})
test('manuscript citations and equation labels are scoped to the publication', () => {
  const path = 'publications/manuscript-1/manuscript/main.tex'
  const records = [
    ...doc(
      'publications/manuscript-1/manuscript.json',
      JSON.stringify({ id: 'manuscript-1', type: 'manuscript', title: 'Local study' }),
    ),
    ...doc(path, '\\cite{key}\n\\label{eq:1}\n%\\cite{skipped}'),
    ...doc('literature/papers/art/paper.yaml', 'id: art\ntitle: Article\ncitation_key: key'),
  ]
  const index = build(records, empty)
  assert.equal(index.nodes.get('manuscript-1#eq:1').type, 'equation')
  assert.equal(index.edges.find((e) => e.type === 'cites').target, 'art')
  assert.equal(index.edges.filter((e) => e.type === 'cites').length, 1)
})
