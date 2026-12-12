import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import test from 'node:test'
import { runInNewContext } from 'node:vm'
import { patchPdfTextLayer } from '../scripts/pdfjs-text-layer.mjs'

const require = createRequire(import.meta.url)
const pdfjs = await readFile(require.resolve('pdfjs-dist'), 'utf8')

function textLayerFrom(source) {
  const start = source.indexOf('const MAX_TEXT_DIVS_TO_RENDER =')
  const end = source.indexOf(';// ./src/display/xfa_text.js', start)
  assert.ok(start >= 0 && end > start)

  const element = () => ({
    style: {}, setAttribute() {}, append() {}, remove() {},
    getBoundingClientRect: () => ({ height: 1 }),
  })
  function canvas() {
    const context = {
      font: '10px sans-serif',
      measureText(text) {
        return { width: text.length * parseFloat(this.font) / 2, fontBoundingBoxAscent: 24, fontBoundingBoxDescent: 6 }
      },
      get canvas() { return backing }
    }
    const backing = {
      set width(_) { context.font = '10px sans-serif' },
      set height(_) { context.font = '10px sans-serif' },
      getContext: () => context,
    }
    return backing
  }
  return runInNewContext(source.slice(start, end) + '\nTextLayer', {
    ReadableStream, document: { body: element(), createElement: tag => tag === 'canvas' ? canvas() : element() },
    util_FeatureTest: { platform: {} },
    shadow: (object, key, value) => Object.defineProperty(object, key, { value }).valueOf()[key],
    setLayerDimensions() {},
    Util: {
      transform: (_page, transform) => transform,
    },
  })
}

async function measure(TextLayer, size = 30) {
  const container = { append() {}, style: {} }
  const layer = new TextLayer({
    container,
    viewport: { scale: 1, rotation: 0, rawDims: { pageWidth: 560, pageHeight: 560, pageX: 0, pageY: 0 } },
    textContentSource: {
      items: [{ str: 'Research', fontName: 'fixture', transform: [size, 0, 0, size, 70, 480], width: size * 4, height: size }],
      styles: { fixture: { fontFamily: 'sans-serif' } },
      lang: 'en',
    },
  })
  await layer.render()
  return layer.textDivs[0].style.transform.trim()
}

test('PDF text near the 30-point cache boundary measures the same on first render and after navigation', async () => {
  const previous = textLayerFrom(pdfjs)
  assert.equal(await measure(previous), 'scaleX(3)')
  await measure(previous, 22)
  assert.equal(await measure(previous), 'scaleX(1)')

  const corrected = textLayerFrom(patchPdfTextLayer(pdfjs))
  assert.equal(await measure(corrected), 'scaleX(1)')
  await measure(corrected, 22)
  assert.equal(await measure(corrected), 'scaleX(1)')
})
