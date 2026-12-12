import { call } from '../api'
import type { Snapshot } from './model'
export const historyCall = <T>(action: string, args: Record<string, unknown> = {}) =>
  call<T>('research_history', { request: { action, ...args } })
export type Review = {
  head: string | null
  commits: string
  dependencies: string[]
  ignored: string
  status: string
}
export type Request = { title?: string; links?: string[]; notes?: string; id?: string; nonce?: number }
export type FileEntry = {
  path: string
  oid: string
  size: number
  mode: string
  text: string | null
  issue?: string
}
export const blob = (hash: string, path: string) => call<ArrayBuffer>('historical_blob', { hash, path })
export async function exportText(extension: string, text: string) {
  let bytes = new TextEncoder().encode(text)
  if (extension === 'pdf') {
    const { PDFDocument } = await import('pdf-lib')
    const pdf = await PDFDocument.create()
    const canvas = document.createElement('canvas')
    canvas.width = 1200
    canvas.height = 1650
    const ctx = canvas.getContext('2d')!
    let y = 1700
    async function flush() {
      const image = await pdf.embedPng(canvas.toDataURL())
      pdf.addPage([600, 825]).drawImage(image, { x: 0, y: 0, width: 600, height: 825 })
    }
    for (const line of text.split('\n')) {
      for (const part of line.match(/.{1,78}/gu) || ['']) {
        if (y > 1580) {
          if (pdf.getPageCount() || y !== 1700) await flush()
          ctx.fillStyle = 'white'
          ctx.fillRect(0, 0, 1200, 1650)
          ctx.fillStyle = '#182520'
          ctx.font = '22px monospace'
          y = 70
        }
        ctx.fillText(part, 55, y, 1090)
        y += 32
      }
    }
    await flush()
    bytes = new Uint8Array(await pdf.save())
  }
  if (extension === 'html')
    bytes = new TextEncoder().encode(
      '<!doctype html><meta charset="utf-8"><pre>' +
        text.replaceAll('&', '&amp;').replaceAll('<', '&lt;') +
        '</pre>',
    )
  return call<string | null>('graph_export', { extension, bytes: Array.from(bytes) })
}
export const csv = (rows: string[][]) =>
  rows
    .map((row) => row.map((v) => '"' + v.replace(/^[=+@-]/, "'$&").replaceAll('"', '""') + '"').join(','))
    .join('\n')
export const summary = (s: Snapshot) =>
  [s.title, s.tag, s.commit, s.author, s.created, s.description, s.notes, ...s.dependencies].join('\n')
