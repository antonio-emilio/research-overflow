import { call } from '../api'
import type { Core } from 'cytoscape'
import type { Entity, Edge } from './model'
function xml(s: string) {
  return s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;')
}
export async function exportGraph(cy: Core, format: string, nodes: Entity[], edges: Edge[]) {
  let text = ''
  const titles = new Map(nodes.map((n) => [n.id, n.title]))
  let extension = format
  if (format === 'json') text = JSON.stringify({ nodes, edges }, null, 2)
  if (format.endsWith('csv')) {
    extension = 'csv'
    const rows =
      format === 'nodes.csv'
        ? [
            ['id', 'type', 'title', 'path', 'tags'],
            ...nodes.map((n) => [n.id, n.type, n.title, n.path, n.tags.join(', ')]),
          ]
        : [
            ['source', 'target', 'type', 'origin', 'description', 'evidence'],
            ...edges.map((e) => [
              e.source,
              e.target,
              e.type,
              e.origin,
              e.description || '',
              e.evidence || '',
            ]),
          ]
    text = rows
      .map((row) => row.map((v) => '"' + v.replace(/^[=+@-]/, "'$&").replaceAll('"', '""') + '"').join(','))
      .join('\n')
  }
  if (format === 'md') {
    const link = (id: string) => '[[' + id + '|' + titles.get(id) + ']]'
    text =
      '# Research context\n\n' +
      nodes
        .map(
          (n) =>
            '## ' +
            link(n.id) +
            '\n\n' +
            edges
              .filter((e) => e.source === n.id || e.target === n.id)
              .map(
                (e) =>
                  '- ' +
                  link(e.source) +
                  ' → ' +
                  e.type +
                  ' → ' +
                  link(e.target) +
                  ' · ' +
                  [e.description, e.evidence, e.origin].filter(Boolean).join(' · '),
              )
              .join('\n'),
        )
        .join('\n\n')
  }
  if (format === 'graphml' || format === 'gexf') {
    const ml = format === 'graphml'
    const ids = new Map(nodes.map((n, i) => [n.id, 'n' + i]))
    text =
      (ml
        ? '<graphml xmlns="http://graphml.graphdrawing.org/xmlns"><key id="label" for="all" attr.name="label" attr.type="string"/><graph edgedefault="directed">'
        : '<gexf xmlns="http://gexf.net/1.3" version="1.3"><graph defaultedgetype="directed"><nodes>') +
      nodes
        .map(
          (n) =>
            '<node id="' +
            ids.get(n.id) +
            '"' +
            (ml
              ? '><data key="label">' + xml(n.title) + '</data></node>'
              : ' label="' + xml(n.title) + '"/>'),
        )
        .join('') +
      (ml ? '' : '</nodes><edges>') +
      edges
        .map(
          (e, i) =>
            '<edge id="e' +
            i +
            '" source="' +
            ids.get(e.source) +
            '" target="' +
            ids.get(e.target) +
            '"' +
            (ml ? '><data key="label">' + xml(e.type) + '</data></edge>' : ' label="' + xml(e.type) + '"/>'),
        )
        .join('') +
      (ml ? '</graph></graphml>' : '</edges></graph></gexf>')
  }
  if (format === 'svg') {
    const b = cy.elements().boundingBox()
    text =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="' +
      [b.x1, b.y1, b.w, b.h].join(' ') +
      '">' +
      cy
        .edges()
        .map(
          (e) =>
            '<line x1="' +
            e.source().position('x') +
            '" y1="' +
            e.source().position('y') +
            '" x2="' +
            e.target().position('x') +
            '" y2="' +
            e.target().position('y') +
            '" stroke="' +
            xml(e.data('color')) +
            '"/>',
        )
        .join('') +
      cy
        .nodes()
        .map(
          (n) =>
            '<g transform="translate(' +
            n.position('x') +
            ' ' +
            n.position('y') +
            ')"><circle r="' +
            n.width() / 2 +
            '" fill="' +
            xml(n.data('color')) +
            '"/><text y="30" text-anchor="middle">' +
            xml(n.data('title')) +
            '</text></g>',
        )
        .join('') +
      '</svg>'
  }
  const bytes =
    format === 'png'
      ? new Uint8Array(
          await cy.png({ full: true, maxWidth: 4096, maxHeight: 4096, output: 'blob' }).arrayBuffer(),
        )
      : new TextEncoder().encode(text)
  return call<string | null>('graph_export', { extension, bytes: Array.from(bytes) })
}
