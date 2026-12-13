import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { ArrowLeft, ArrowRight, BookMarked, Download, Highlighter, Minus, Plus, Quote, RotateCw, Search, ShieldCheck, Trash2 } from 'lucide-react'
import { getDocument, GlobalWorkerOptions, TextLayer, type PDFDocumentProxy, type RenderTask } from 'pdfjs-dist'
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url'
import 'pdfjs-dist/web/pdf_viewer.css'
import { PDFDocument, rgb } from 'pdf-lib'
import { call, type Document, type Paper } from './api'
import { colorKeys, colorLabel, emptyReading, palette, updatePaper, type HighlightColor, type ReadingPreferences } from './reading'

GlobalWorkerOptions.workerSrc = worker
type Mark = {
  id: string; paperId: string; checksum: string; page: number; kind: 'highlight' | 'quotation' | 'bookmark'
  text: string; comment: string; date: string; rectangles: [number, number, number, number][]
  color?: HighlightColor
}
export type ReadingView = { page: number; zoom: number; fit: 'width' | 'page' | null; turns: number }
type Props = { evidence?:(id:string)=>void; compiled?:{initial?:ReadingView;remember?:(view:ReadingView)=>void;id:string;token:string;point?:{page:number,x:number,y:number};reverse:(page:number,x:number,y:number)=>void}; historical?:{hash:string;annotations:string}; connections:(id:string)=>number; jump?:{id:string;page:number}; graph:(id:string,action:string,passage?:string)=>void; path: string; paper?: Paper; onPage?: (page: number) => void; report: (message: unknown) => void
  preferences?: ReadingPreferences; editColors?: () => void; onNotesDirty?: (dirty: boolean) => void; saveRequest?: number }
type PageFrame = {
  key: string
  width: number
  height: number
  canvas: HTMLCanvasElement
  textLayer: HTMLDivElement
  textReady: boolean
}

function rotateRectangle(rect: Mark['rectangles'][number], turns: number): Mark['rectangles'][number] {
  const [left, top, right, bottom] = rect
  switch (turns % 4) {
    case 1: return [1 - bottom, left, 1 - top, right]
    case 2: return [1 - right, 1 - bottom, 1 - left, 1 - top]
    case 3: return [top, 1 - right, bottom, 1 - left]
    default: return rect
  }
}

export function Reader({ evidence,compiled,historical,connections,jump, graph, path, paper, onPage, report, preferences = emptyReading, editColors, onNotesDirty, saveRequest }: Props) {
  const [source, setSource] = useState<{ bytes: Uint8Array; checksum: string; pdf: PDFDocumentProxy }>()
  const [page, setPage] = useState(compiled?.initial?.page ?? paper?.page ?? 1)
  const [zoom, setZoom] = useState(compiled?.initial?.zoom ?? 1)
  const [turns, setTurns] = useState(compiled?.initial?.turns ?? 0)
  const [fit, setFit] = useState<'width' | 'page' | null>(compiled?.initial ? compiled.initial.fit : compiled ? 'width' : null)
  const [viewportSize, setViewportSize] = useState({ width: 0, height: 0 })
  const [frame, setFrame] = useState<PageFrame>()
  const [pageError, setPageError] = useState('')
  const [deletedMark, setDeletedMark] = useState<Mark>()
  const [marks, setMarks] = useState<Mark[]>([])
  const [revision, setRevision] = useState<string>()
  const [ready, setReady] = useState(false)
  const [busy, setBusy] = useState(false)
  const [panel, setPanel] = useState(true)
  const [panelTab, setPanelTab] = useState<'annotations' | 'notes'>('annotations')
  const [highlightColor, setHighlightColor] = useState<HighlightColor>('yellow')
  const [colorFilter, setColorFilter] = useState<HighlightColor | ''>('')
  const [query, setQuery] = useState('')
  const [findOpen, setFindOpen] = useState(false)
  const [finding, setFinding] = useState(false)
  const [results, setResults] = useState<number[]>()
  const [selectedMark, setSelectedMark] = useState<string>()
  const sheet = useRef<HTMLDivElement>(null)
  const pageLayers = useRef<HTMLDivElement>(null)
  const scrollBox = useRef<HTMLDivElement>(null)
  const currentPage = useRef(page)
  const remember = compiled?.remember
  useEffect(() => {
    currentPage.current = page
    remember?.({page, zoom, fit, turns})
  }, [remember, page, zoom, fit, turns])
  const activeSearch = useRef(0)
  const pageWrite = useRef(Promise.resolve())
  const fitWidth = fit ? viewportSize.width : 0
  const fitHeight = fit === 'page' ? viewportSize.height : 0
  const frameKey = `${source?.checksum ?? ''}:${page}:${turns}:${zoom}:${fitWidth}:${fitHeight}`
  const visibleFrame = frame?.key === frameKey ? frame : undefined

  useEffect(() => {
    if (!scrollBox.current) return
    const observer = new ResizeObserver(([entry]) => {
      const width = Math.floor(entry.contentRect.width)
      const height = Math.floor(entry.contentRect.height)
      if (width > 0 && height > 0) {
        setViewportSize(current => current.width === width && current.height === height ? current : { width, height })
      }
    })
    observer.observe(scrollBox.current)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    let cancelled = false
    let loading: ReturnType<typeof getDocument> | undefined
    async function load() {
      const bytes = new Uint8Array(compiled?await call<ArrayBuffer>('latex_binary',{id:compiled.id,token:compiled.token}):await call<ArrayBuffer>(historical?'historical_blob':'pdf', { path, hash:historical?.hash }))
      if (cancelled) return
      const hash = await crypto.subtle.digest('SHA-256', bytes)
      const checksum = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
      if (cancelled) return
      loading = getDocument({
        data: bytes.slice(), isEvalSupported: false, useSystemFonts: true,
        isOffscreenCanvasSupported: false, isImageDecoderSupported: false, enableHWA: false,
        cMapUrl: new URL('pdfjs/cmaps/', document.baseURI).href,
        cMapPacked: true,
        standardFontDataUrl: new URL('pdfjs/standard_fonts/', document.baseURI).href,
      })
      const pdf = await loading.promise
      if (!cancelled) {
        setPage(Math.min(currentPage.current, pdf.numPages))
        setSource({ bytes, checksum, pdf })
      }
    }
    void load().catch(error => { if (!cancelled) report(error) })
    return () => { cancelled = true; activeSearch.current++; void loading?.destroy() }
  }, [path, report,historical?.hash,compiled?.token])

  useEffect(() => {
    if (!paper) return
    let cancelled = false
    if(historical){try{setMarks(JSON.parse(historical.annotations));setReady(true)}catch(error){report(error)}return}
    call<Document | null>('annotation_document', { id: paper.id }).then(doc => {
      if (cancelled) return
      setMarks(doc ? JSON.parse(doc.text) as Mark[] : [])
      setRevision(doc?.revision)
      setReady(true)
    }).catch(error => { if (!cancelled) report(error) })
    return () => { cancelled = true }
  }, [paper?.id, report])

  useEffect(() => {
    if (!source) return
    let cancelled = false
    let drawing: RenderTask | undefined
    let layer: TextLayer | undefined
    setPageError('')
    async function render(pdf: PDFDocumentProxy) {
      const pdfPage = await pdf.getPage(page)
      if (cancelled) return
      const rotation = (pdfPage.rotate + turns * 90) % 360
      const base = pdfPage.getViewport({ scale: 1, rotation })
      const scale = fitWidth
        ? Math.max(.15, Math.min(4, fitWidth / base.width, fitHeight ? (fitHeight - 34) / base.height : 4))
        : zoom
      const viewport = pdfPage.getViewport({ scale, rotation })
      const canvas = document.createElement('canvas')
      canvas.dataset.scale=String(scale)
      const pixelRatio = Math.min(2, window.devicePixelRatio || 1)
      canvas.width = Math.ceil(viewport.width * pixelRatio)
      canvas.height = Math.ceil(viewport.height * pixelRatio)
      const context = canvas.getContext('2d', { alpha: false, willReadFrequently: true })
      if (!context) throw new Error('Canvas is unavailable.')
      canvas.style.width = `${viewport.width}px`
      canvas.style.height = `${viewport.height}px`
      const layerElement = document.createElement('div')
      layerElement.className = 'textLayer'
      layerElement.style.setProperty('--scale-factor', String(scale))
      drawing = pdfPage.render({
        canvasContext: context, viewport,
        transform: [canvas.width / viewport.width, 0, 0, canvas.height / viewport.height, 0, 0],
      })
      // PDF.js resolves the font dependencies while painting the canvas.
      await drawing.promise
      if (cancelled) return
      // Synchronize WebKit’s drawing buffer before attaching this page to the document.
      context.getImageData(0, 0, 1, 1)
      let textReady = true
      try {
        layer = new TextLayer({ textContentSource: pdfPage.streamTextContent(), container: layerElement, viewport })
        await layer.render()
      } catch (error) {
        if (cancelled) return
        layerElement.replaceChildren()
        textReady = false
        report(error)
      }
      if (!cancelled) setFrame({ key: frameKey, width: viewport.width, height: viewport.height, canvas, textLayer: layerElement, textReady })
    }
    void render(source.pdf).catch(error => { if (!cancelled) setPageError(String(error)) })
    return () => { cancelled = true; drawing?.cancel(); layer?.cancel() }
  }, [source, page, zoom, turns, fitWidth, fitHeight, frameKey, report])

  useLayoutEffect(() => {
    if (visibleFrame) pageLayers.current?.replaceChildren(visibleFrame.canvas, visibleFrame.textLayer)
  }, [visibleFrame])

  useEffect(() => {
    if (!selectedMark || !marks.some(mark => mark.id === selectedMark && mark.page === page)) return
    sheet.current?.querySelector<HTMLElement>(`[data-mark="${CSS.escape(selectedMark)}"]`)?.scrollIntoView({ block: 'center', inline: 'center' })
  }, [selectedMark, page, marks, visibleFrame])

  const cursor=useRef<HTMLSpanElement>(null)
  useEffect(()=>{if(compiled?.point){setTurns(0);navigate(compiled.point.page)}},[compiled?.point])
  useEffect(()=>{if(compiled?.point?.page===page&&visibleFrame)cursor.current?.scrollIntoView({block:'center',inline:'center'})},[visibleFrame,compiled?.point,page])
  function navigate(next: number) {
    if (next < 1 || next > (source?.pdf.numPages ?? 0)) return
    currentPage.current = next
    setPage(next)
    if (onPage) pageWrite.current = pageWrite.current.then(() => onPage(next)).catch(report)
  }

  useEffect(()=>{
    if(!jump||!source)return
    navigate(jump.page)
    setSelectedMark(jump.id)
    setPanel(true);setPanelTab('annotations');setColorFilter('')
  },[jump,source])
  async function find() {
    const term = query.trim().toLowerCase()
    if (!source || !term) return
    const token = ++activeSearch.current
    const matches: number[] = []
    setFinding(true)
    setResults(undefined)
    try {
      for (let index = 1; index <= source.pdf.numPages; index++) {
        const pdfPage = await source.pdf.getPage(index)
        const contents = await pdfPage.getTextContent()
        if (token !== activeSearch.current) return
        if (contents.items.map(item => 'str' in item ? item.str : '').join(' ').toLowerCase().includes(term)) matches.push(index)
      }
      setResults(matches)
    } catch (error) { if (token === activeSearch.current) report(error) }
    finally { if (token === activeSearch.current) setFinding(false) }
  }

  async function store(next: Mark[]) {
    if (historical || !paper || !ready || busy || source?.checksum !== paper.checksum) return
    setBusy(true)
    try {
      const newRevision = await call<string>('save_annotations', { id: paper.id, data: next, revision })
      const removed=next.length < marks.length ? marks.find((mark,index)=>next[index]?.id!==mark.id) : undefined
      if(removed)setDeletedMark(removed)
      else if(deletedMark&&next.some(item=>item.id===deletedMark.id))setDeletedMark(undefined)
      setMarks(next)
      setRevision(newRevision)
      return true
    } catch (error) { report(error) }
    finally { setBusy(false) }
  }

  function capture(kind: Mark['kind'], extract=false) {
    if (!paper || !sheet.current || !visibleFrame) return
    const selection = window.getSelection()
    const bounds = sheet.current.getBoundingClientRect()
    const normalize = (value: number) => Math.min(1, Math.max(0, value))
    const rectangles: Mark['rectangles'] = []
    let text = ''
    if (kind !== 'bookmark') {
      if (!selection?.rangeCount || !selection.toString().trim()) { report('Select text on the PDF page first.'); return }
      const range = selection.getRangeAt(0)
      if (!visibleFrame.textLayer.contains(range.commonAncestorContainer)) { report('Select text within this PDF page.'); return }
      text = selection.toString()
      for (const rect of range.getClientRects()) {
        if (rect.width && rect.height) rectangles.push(rotateRectangle([
          normalize((rect.left - bounds.left) / bounds.width), normalize((rect.top - bounds.top) / bounds.height),
          normalize((rect.right - bounds.left) / bounds.width), normalize((rect.bottom - bounds.top) / bounds.height),
        ], 4 - turns))
      }
    }
    const id=crypto.randomUUID()
    void store([...marks, { id, paperId: paper.id, checksum: paper.checksum, page, kind, text, comment: '',
      date: new Date().toISOString(), rectangles, ...(kind === 'highlight' ? { color: highlightColor } : {}) }])
      .then(saved=>{if(saved&&extract)evidence?.(id)})
    selection?.removeAllRanges()
  }

  async function exportPdf() {
    if (!source || !paper || busy) return
    setBusy(true)
    try {
      const output = await PDFDocument.load(source.bytes)
      for (const mark of marks.filter(mark => mark.checksum === source.checksum)) {
        const target = output.getPages()[mark.page - 1]
        if (!target) continue
        const original = await source.pdf.getPage(mark.page)
        const viewport = original.getViewport({ scale: 1 })
        for (const [x1, y1, x2, y2] of mark.rectangles) {
          const a = viewport.convertToPdfPoint(x1 * viewport.width, y1 * viewport.height)
          const b = viewport.convertToPdfPoint(x2 * viewport.width, y2 * viewport.height)
          const fill = palette[mark.kind === 'quotation' ? 'blue' : mark.color ?? 'yellow']?.fill ?? palette.yellow.fill
          const channel = (offset: number) => parseInt(fill.slice(offset, offset + 2), 16) / 255
          target.drawRectangle({ x: Math.min(a[0], b[0]), y: Math.min(a[1], b[1]), width: Math.abs(b[0] - a[0]), height: Math.abs(b[1] - a[1]), color: rgb(channel(1), channel(3), channel(5)), opacity: 0.35 })
        }
      }
      const bytes = Array.from(await output.save())
      const exported = await call<string>('export_pdf', { id: paper.id, bytes })
      report(`Exported ${exported}`)
    } catch (error) { report(error) }
    finally { setBusy(false) }
  }

  const verified = !!source && source.checksum === paper?.checksum
  return <div className="reader">
    <div className="toolbar">
      <button title="Previous page" disabled={page <= 1} onClick={() => navigate(page - 1)}><ArrowLeft /></button>
      <span>Page {page} / {source?.pdf.numPages ?? '…'}</span>
      <button title="Next page" disabled={!source || page >= source.pdf.numPages} onClick={() => navigate(page + 1)}><ArrowRight /></button>
      <button title="Zoom out" disabled={!fit && zoom <= .5} onClick={() => { setFit(null); setZoom(Math.max(.5, zoom - .15)) }}><Minus /></button>
      <span>{fit ? `Fit ${fit}` : `${Math.round(zoom * 100)}%`}</span>
      <button title="Zoom in" disabled={!fit && zoom >= 3} onClick={() => { setFit(null); setZoom(Math.min(3, zoom + .15)) }}><Plus /></button>
      <select aria-label="PDF zoom mode" value={fit ?? ''} onChange={event => setFit(event.target.value === 'width' || event.target.value === 'page' ? event.target.value : null)}>
        <option value="">Manual zoom</option><option value="width">Fit width</option><option value="page">Fit page</option>
      </select>
      <button title="Rotate page" onClick={() => setTurns((turns + 1) % 4)}><RotateCw /></button>
      <button title="Find text in PDF" onClick={() => setFindOpen(!findOpen)}><Search /></button>
      {historical&&paper&&<button onClick={()=>setPanel(!panel)}>Annotations</button>}
      {paper && !historical && <>
        <button disabled={!verified || !ready || busy || !visibleFrame?.textReady} onMouseDown={e => e.preventDefault()} onClick={() => capture('highlight')}><Highlighter /> Highlight</button>
        <select className="highlight-color" aria-label="Highlight color" value={highlightColor} onChange={e => setHighlightColor(e.target.value as HighlightColor)}>
          {colorKeys.map(color => <option key={color} value={color}>{palette[color].name} · {colorLabel(preferences, color)}</option>)}
        </select>
        <button disabled={!verified || !ready || busy || !visibleFrame?.textReady} onMouseDown={e => e.preventDefault()} onClick={() => capture('quotation')}><Quote /> Quote</button>
        {evidence&&<button disabled={!verified||!ready||busy||!visibleFrame?.textReady} onMouseDown={e=>e.preventDefault()} onClick={()=>capture('quotation',true)}>Quote as evidence</button>}
        <button title="Bookmark this page" disabled={!verified || !ready || busy || !visibleFrame} onClick={() => capture('bookmark')}><BookMarked /></button>
        <button disabled={!verified || !ready || busy} onClick={() => void exportPdf()}><Download /> Export flattened PDF</button>
        <button onClick={() => setPanel(!panel)}>Annotations</button>
        {paper&&<button onMouseDown={e=>e.preventDefault()} onClick={()=>graph(paper.id,'concept',window.getSelection()?.toString())}>Concept from selection</button>}
      </>}
    </div>
    {findOpen && <form className="toolbar pdf-find" onSubmit={event => { event.preventDefault(); void find() }}>
      <input aria-label="Find text in PDF" value={query} onChange={event => setQuery(event.target.value)} />
      <button disabled={!source || finding || !query.trim()}>Find text</button>
      {finding && <button type="button" onClick={() => { activeSearch.current++; setFinding(false) }}>Cancel search</button>}
      {results?.length === 0 && <span>No matching pages.</span>}
      {!!results?.length && <select aria-label="Matching PDF pages" value={results.includes(page) ? page : ''} onChange={event => navigate(Number(event.target.value))}>
        {!results.includes(page) && <option value="">Choose a matching page</option>}
        {results.map(result => <option key={result} value={result}>Page {result}</option>)}
      </select>}
    </form>}
    <div className="reading-layout">
      <div className="pdf-scroll" ref={scrollBox}>
        {paper && source && !verified && <p role="alert">The original PDF checksum differs from the recorded checksum.</p>}
        {paper && verified && <p className="verification"><ShieldCheck /> Original verified</p>}
        {pageError && <p role="alert">Could not render page {page}. {pageError}</p>}
        {!visibleFrame && !pageError && <p role="status">{source ? `Rendering page ${page}…` : 'Loading PDF…'}</p>}
        {visibleFrame && <div className="sheet" onDoubleClick={e=>{
          if(!compiled)return
          if(turns){report('Reset rotation for SyncTeX');return}
          const box=e.currentTarget.getBoundingClientRect(), scale=Number(visibleFrame.canvas.dataset.scale)
          compiled.reverse(page,(e.clientX-box.left)/scale,(e.clientY-box.top)/scale)
        }} ref={sheet} style={{ width: visibleFrame.width, height: visibleFrame.height }}>
          {compiled?.point?.page===page&&!turns&&<span ref={cursor} className="lt-position" style={{left:compiled.point.x*Number(visibleFrame.canvas.dataset.scale),top:compiled.point.y*Number(visibleFrame.canvas.dataset.scale)}}/>}
          <div className="mark-layer">{marks.filter(mark => mark.page === page && mark.checksum === source?.checksum).flatMap(mark =>
            mark.rectangles.map((rect, i) => {
              const [x1,y1,x2,y2] = rotateRectangle(rect, turns)
              const fill = palette[mark.kind === 'quotation' ? 'blue' : mark.color ?? 'yellow']?.fill ?? palette.yellow.fill
              return <div key={`${mark.id}-${i}`} data-mark={mark.id} className={mark.kind} style={{ left: `${x1 * 100}%`, top: `${y1 * 100}%`, width: `${(x2-x1)*100}%`, height: `${(y2-y1)*100}%`, background: fill + '66' }} />
            }))}</div>
          <div className="page-layers" ref={pageLayers} />
        </div>}
      </div>
      {paper && <aside className="annotation-panel" hidden={!panel}>
        {!historical&&<><div className="reading-panel-tabs"><button aria-pressed={panelTab === 'annotations'} onClick={() => setPanelTab('annotations')}>Annotations</button><button aria-pressed={panelTab === 'notes'} onClick={() => setPanelTab('notes')}>Article notes</button></div>
        <div hidden={panelTab !== 'notes'}><ArticleNotes paper={paper} report={report} onDirty={onNotesDirty} saveRequest={saveRequest} /></div></>}
        <div hidden={panelTab !== 'annotations'}>
        {editColors && <button onClick={editColors}>Edit color labels</button>}
        <select aria-label="Filter highlights by color" value={colorFilter} onChange={e => setColorFilter(e.target.value as HighlightColor | '')}>
          <option value="">All annotations</option>
          {colorKeys.map(color => <option key={color} value={color}>{palette[color].name} · {colorLabel(preferences, color)}</option>)}
        </select>
        {deletedMark&&<button disabled={busy||!verified} onClick={()=>void store([...marks,deletedMark])}>Undo annotation deletion</button>}
        {!marks.length && <p>Select text to highlight it or save a quotation.</p>}
        {marks.filter(mark => !colorFilter || (mark.kind === 'highlight' && (mark.color ?? 'yellow') === colorFilter)).map(mark => <article key={mark.id}>{evidence&&mark.text&&<button disabled={!verified||mark.checksum!==source?.checksum} onClick={()=>evidence(mark.id)}>Evidence / extract</button>}{!historical&&<button onClick={()=>graph(mark.id,'local')}>Local graph</button>}
          <button className="link-button" onClick={() => { navigate(mark.page); setSelectedMark(mark.id) }}>{mark.kind} · Page {mark.page}</button>
          {!historical&&mark.kind === 'highlight' && <select aria-label="Change highlight color" disabled={busy || !verified} value={mark.color ?? 'yellow'}
            onChange={e => void store(marks.map(item => item.id === mark.id ? { ...item, color: e.target.value as HighlightColor } : item))}>
            {colorKeys.map(color => <option key={color} value={color}>{palette[color].name} · {colorLabel(preferences, color)}</option>)}
          </select>}
          <p>{mark.text}</p>
          {historical?<p>{mark.comment}</p>:<><textarea aria-label="Annotation comment" defaultValue={mark.comment} disabled={busy || !verified} onBlur={event => {
            const comment = event.target.value
            if (comment !== mark.comment) void store(marks.map(item => item.id === mark.id ? { ...item, comment } : item))
          }} />
          <button title="Delete annotation" disabled={busy || !verified} onClick={() => {
            const count=connections(mark.id)
            if (window.confirm('Delete this annotation? '+count+' graph relationships are associated with it. Manual links will remain available for repair.')) void store(marks.filter(item => item.id !== mark.id))
          }}><Trash2 /></button></>}
        </article>)}</div>
      </aside>}
    </div>
  </div>
}

function ArticleNotes({ paper, report, onDirty, saveRequest }: { paper: Paper; report: Props['report']; onDirty?: Props['onNotesDirty']; saveRequest?: number }) {
  const [original, setOriginal] = useState(paper.notes)
  const [notes, setNotes] = useState(paper.notes)
  const [saving, setSaving] = useState(false)
  const dirty = notes !== original
  useEffect(() => {
    if (!dirty) { setNotes(paper.notes); setOriginal(paper.notes) }
  }, [paper.notes])
  useEffect(() => { onDirty?.(dirty) }, [dirty])
  async function save() {
    if (!dirty || saving) return
    setSaving(true)
    try {
      const updated = await updatePaper(paper.id, latest => {
        if (latest.notes !== original) throw new Error('Article notes changed elsewhere. Copy your edits before reopening the article.')
        return { ...latest, notes }
      })
      setOriginal(updated.notes)
    } catch (error) { report(error) }
    finally { setSaving(false) }
  }
  useEffect(() => { if (saveRequest) void save() }, [saveRequest])
  return <fieldset disabled={saving} className="article-notes">
    <label>General notes and opinions<textarea rows={12} value={notes} onChange={e => setNotes(e.target.value)} /></label>
    <button disabled={!dirty} onClick={() => void save()}>Save article notes</button>
  </fieldset>
}
