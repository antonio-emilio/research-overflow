import { call } from '../api'
import { flow, type Review } from './model'
import { exportText } from '../planning/io'

const escapeXML = (s: string) => s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
export function diagram(r: Review) {
  const { counts: c, reasons } = flow(r)
  const providers = new Map<string, number>()
  for (const b of r.batches) providers.set(b.provider, (providers.get(b.provider) || 0) + b.ids.length)
  const box = (x: number, y: number, lines: string[], side = false) => {
    const h = 20 + lines.length * 24
    return (
      '<g transform="translate(' +
      x +
      ' ' +
      y +
      ')"><rect width="332" height="' +
      h +
      '" rx="7" fill="' +
      (side ? '#f3eee5' : '#e3f1ec') +
      '" stroke="#72978a"/>' +
      lines
        .map(
          (line, i) =>
            '<text x="12" y="' +
            (26 + 24 * i) +
            '" ' +
            (line.length > 38 ? 'textLength="304" lengthAdjust="spacingAndGlyphs"' : '') +
            '>' +
            escapeXML(line) +
            '</text>',
        )
        .join('') +
      '</g>'
    )
  }
  const steps = [
    {
      main: ['Records identified · ' + c.Identified, ...[...providers].map(([k, n]) => k + ' · ' + n)],
      side: ['Duplicates · ' + c.Duplicates, 'Other removals · ' + c['Removed before screening']],
    },
    {
      main: ['Records screened · ' + c.Screened],
      side: ['Screening exclusions · ' + c['Screening exclusions']],
    },
    { main: ['Reports sought · ' + c['Reports sought']], side: ['Not retrieved · ' + c['Not retrieved']] },
    {
      main: ['Reports assessed · ' + c['Reports assessed']],
      side: ['Reports excluded · ' + c['Full text exclusions'], ...reasons.map(([k, n]) => k + ' · ' + n)],
    },
    {
      main: ['Included reports · ' + c['Included reports'], 'Distinct studies · ' + c['Distinct studies']],
      side: [],
    },
  ]
  let y = 52,
    body = ''
  for (const step of steps) {
    const next = y + 60 + 24 * Math.max(step.main.length, step.side.length)
    body += box(10, y, step.main)
    if (step.side.length)
      body +=
        box(392, y, step.side, true) +
        '<path d="M342 ' +
        (y + 22) +
        'h47 M176 ' +
        (y + 20 + 24 * step.main.length) +
        'V' +
        (next - 3) +
        '" marker-end="url(#arrow)" stroke="#324f42"/>'
    y = next
  }
  return (
    '<svg xmlns="http://www.w3.org/2000/svg" width="740" height="' +
    (y + 28) +
    '" viewBox="0 0 740 ' +
    (y + 28) +
    '" font-family="sans-serif" font-size="15" fill="#18362a"><rect width="100%" height="100%" fill="white"/><defs><marker id="arrow" orient="auto" markerWidth="7" markerHeight="7" refX="6" refY="3"><path d="M0 0L6 3L0 6Z"/></marker></defs><text x="12" y="30">Review flow · ' +
    c.Pending +
    ' pending decisions</text>' +
    body +
    '<text x="12" y="' +
    y +
    '">Adapted from PRISMA 2020 · Page et al. · prisma-statement.org · CC BY 4.0</text></svg>'
  )
}
export async function exportDiagram(r: Review, extension: string) {
  const svg = diagram(r)
  if (extension === 'svg') return exportText(extension, svg)
  const img = new Image()
  img.src = 'data:image/svg+xml,' + encodeURIComponent(svg)
  await img.decode()
  const canvas = document.createElement('canvas')
  canvas.width = img.width * 2
  canvas.height = img.height * 2
  const ctx = canvas.getContext('2d')!
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height)
  const blob = await new Promise<Blob>((ok, fail) =>
    canvas.toBlob((b) => (b ? ok(b) : fail(Error('Image too large')))),
  )
  let bytes: Uint8Array = new Uint8Array(await blob.arrayBuffer())
  if (extension === 'pdf') {
    const { PDFDocument } = await import('pdf-lib')
    const doc = await PDFDocument.create()
    const png = await doc.embedPng(bytes)
    doc.addPage([img.width, img.height]).drawImage(png, { width: img.width, height: img.height })
    bytes = await doc.save()
  }
  return call('graph_export', { extension, bytes: Array.from(bytes) })
}
