// Resizing the measurement canvas resets ctx.font. PDF.js 4.10.38 still
// caches the last requested font, including after the first ascent measurement.
// https://github.com/mozilla/pdf.js/issues/21578
export function patchPdfTextLayer(source) {
  const fontCheck = 'if (size === cached.size && family === cached.family) {'
  const assignment = 'ctx.font = `${size}px ${family}`;\n    cached.size = size;'
  if (source.split(fontCheck).length !== 2 || source.split(assignment).length !== 2) {
    throw new Error('PDF.js internals changed. Review the text-layer font measurement workaround.')
  }
  return source
    .replace(fontCheck, 'if (size === cached.size && family === cached.family && ctx.font === cached.actualFont) {')
    .replace(assignment, 'ctx.font = `${size}px ${family}`;\n    cached.actualFont = ctx.font;\n    cached.size = size;')
}

export default function pdfTextLayerPatch() {
  return {
    name: 'pdfjs-text-layer-font-reset',
    enforce: 'pre',
    transform(source, id) {
      if (!id.split('?')[0].endsWith('/pdfjs-dist/build/pdf.mjs')) return
      return { code: patchPdfTextLayer(source), map: null }
    },
  }
}
