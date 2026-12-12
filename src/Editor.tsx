import type {Entity} from './graph/model'
import type {CompletionContext} from '@codemirror/autocomplete'
import { EditorState } from '@codemirror/state'
import { useMemo, useEffect, useRef, useState } from 'react'
import CodeMirror from '@uiw/react-codemirror'
import { markdown } from '@codemirror/lang-markdown'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import remarkMath from 'remark-math'
import rehypeKatex from 'rehype-katex'
import 'katex/dist/katex.min.css'
import { ImagePlus, Save } from 'lucide-react'
import { call, filename, type Document } from './api'

const markdownLanguage = markdown()
const editable = /^(roadmaps|knowledge|journal|tasks|projects|experiments|publications|templates|literature\/reviews)\/.+\.md$/

function WorkspaceImage({ source, alt, documentPath }: { source?: string; alt?: string; documentPath: string }) {
  const [url, setUrl] = useState<string>()
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    setUrl(undefined)
    setFailed(false)
    if (!source || /^(?:\w+:|\/)/.test(source)) return
    const parts = documentPath.split('/').slice(0, -1)
    for (const item of source.split('/')) {
      if (item === '..') {
        if (!parts.length) return
        parts.pop()
      } else if (item && item !== '.') parts.push(item)
    }
    const path = parts.join('/')
    if (!path.startsWith('assets/')) return
    let cancelled = false
    let objectUrl: string | undefined
    call<ArrayBuffer>('load_image', { path }).then(bytes => {
      if (cancelled) return
      const type = path.endsWith('.jpg') || path.endsWith('.jpeg') ? 'jpeg' : path.split('.').at(-1)
      objectUrl = URL.createObjectURL(new Blob([bytes], { type: `image/${type}` }))
      setUrl(objectUrl)
    }).catch(() => { if (!cancelled) setFailed(true) })
    return () => { cancelled = true; if (objectUrl) URL.revokeObjectURL(objectUrl) }
  }, [source, documentPath])
  if (!url || failed) return <span>{alt || 'Image'}{failed ? ' (unavailable)' : ''}</span>
  return <img src={url} alt={alt ?? ''} onError={() => setFailed(true)} />
}

export function Editor({ entities,openEntity,path, dark, report, generation, dirty, onDirty, saveRequest, projectFolder, diagramImages }: {
  entities?:Map<string,Entity>; openEntity:(node:Entity)=>void; path: string; dark: boolean; report: (value: unknown) => void; generation: number
  dirty: boolean; onDirty: (value: boolean) => void; saveRequest: number; projectFolder?: string; diagramImages: string[]
}) {
  const [doc, setDoc] = useState<Document>()
  const [readError, setReadError] = useState('')
  const [text, setText] = useState('')
  const [mode, setMode] = useState('Split')
  const [busy, setBusy] = useState(false)
  const [conflict, setConflict] = useState(false)
  const current = useRef({ doc, dirty, busy })
  current.current = { doc, dirty, busy }
  const request = useRef(0)
  const completion=useMemo(()=>EditorState.languageData.of(()=>[{autocomplete:(context:CompletionContext)=>{
    const match=context.matchBefore(/\[\[[^\]\n|]*/)
    if(!match||!entities)return null
    const q=match.text.slice(2).toLowerCase()
    const options=[]
    for(const n of entities.values()){
      if(![n.title,n.id,n.meta.project,n.meta.citation_key,...n.aliases].join(' ').toLowerCase().includes(q))continue
      options.push({label:n.title,detail:n.type+' · '+(n.meta.project||n.path),type:'reference',apply:n.id+'|'+n.title+']]'})
      if(options.length===80)break
    }
    return {from:match.from+2,to:context.pos+(context.state.sliceDoc(context.pos,context.pos+2)===']]'?2:0),options,filter:false}
  }}]),[entities])
  const md = path.endsWith('.md')
  const canEdit = projectFolder === undefined && !/^projects\/[^/]+\/files\//.test(path) && editable.test(path)

  async function reload(discard = false) {
    const version = ++request.current
    try {
      const next = projectFolder === undefined
        ? await call<Document>('read_file', { path })
        : await call<Document>('read_project_file', { folder: projectFolder, path })
      if (request.current !== version || current.current.busy) return
      if (current.current.dirty && !discard) {
        setConflict(next.revision !== current.current.doc?.revision)
        return
      }
      setReadError('')
      setDoc(next)
      setText(next.text)
      setConflict(false)
      onDirty(false)
    } catch (error) { if (request.current === version) setReadError(String(error)) }
  }

  useEffect(() => {
    void reload()
    return () => { request.current++ }
  }, [path, generation, projectFolder])

  async function save() {
    if (!canEdit || !doc || !dirty || busy || conflict) return
    request.current++
    setBusy(true)
    try {
      const revision = await call<string>('save_file', { path, text, revision: doc.revision })
      setDoc({ text, revision })
      onDirty(false)
    } catch (error) { report(error) }
    finally { setBusy(false) }
  }
  useEffect(() => { if (saveRequest) void save() }, [saveRequest])

  function insertImage(target: string, alt: string) {
    const relative = '../'.repeat(path.split('/').length - 1) + target
    setText(`${text.trimEnd()}\n\n![${alt}](${relative})\n`)
    onDirty(true)
  }

  async function attach() {
    if (busy || conflict) return
    setBusy(true)
    try {
      const target = await call<string | null>('import_image')
      if (!target) return
      insertImage(target, 'Research figure')
    } catch (error) { report(error) }
    finally { setBusy(false) }
  }

  if (path.startsWith('assets/')&&/\.(png|jpe?g|webp)$/i.test(path))return <article className="markdown"><WorkspaceImage source={path} documentPath="" alt={filename(path)}/></article>
  if (!doc && readError) return <p className="warning" role="alert">{readError}</p>
  if (!doc) return <p className="empty">Opening document…</p>
  return <div className="editor">
    <div className="toolbar">
      <span className="file-path">{path}</span>
      {readError && <span role="alert">{readError}</span>}
      {projectFolder !== undefined && <button onClick={() => void reload()}>Reload file</button>}
      {md && <select aria-label="Editor mode" value={mode} onChange={e => setMode(e.target.value)}><option>Source</option><option>Preview</option><option>Split</option></select>}
      {canEdit && <button title="Insert workspace image" disabled={busy || conflict} onClick={() => void attach()}><ImagePlus /> Attach image</button>}
      {canEdit && diagramImages.length > 0 && <select aria-label="Insert diagram image" disabled={busy || conflict} value=""
        onChange={event => { if (event.target.value) insertImage(event.target.value, 'Diagram') }}>
        <option value="">Insert diagram image</option>
        {diagramImages.map(image => <option value={image} key={image}>{filename(image).replace(/-[0-9a-f]{12}(-[0-9a-f]{12})?\.png$/, '').replaceAll('-', ' ')} · {image.slice(-10, -4)}</option>)}
      </select>}
      {canEdit && <button disabled={!dirty || busy || conflict} onClick={() => void save()}><Save /> Save</button>}
    </div>
    {conflict && <div className="warning" role="alert">This file changed on disk. Copy your edits before reloading. <button onClick={() => { if (window.confirm('Discard the unsaved editor text?')) void reload(true) }}>Reload from disk</button></div>}
    <div className="editor-panes">
      {(!md || mode !== 'Preview') && <div className="source"><CodeMirror
        value={text} height="100%" theme={dark ? 'dark' : 'light'} extensions={md ? [markdownLanguage,completion] : []}
        editable={canEdit && !busy} readOnly={!canEdit || busy} onChange={value => {
          current.current.dirty = value !== doc.text
          setText(value)
          onDirty(current.current.dirty)
        }}
        basicSetup={{ foldGutter: false }}
      /></div>}
      {md && mode !== 'Source' && <article className="markdown"><Markdown remarkPlugins={[remarkGfm, remarkMath]} rehypePlugins={[rehypeKatex]} components={{
        a: ({ children,href }) => {
          let ref=''
          if(href?.startsWith('#entity-')){try{ref=decodeURIComponent(href.slice(8))}catch{return <span>{children}</span>}}
          if(!ref||!entities)return <span>{children}</span>
          const matches=entities.has(ref)?[entities.get(ref)!]:[...entities.values()].filter(n=>[n.title,n.path,n.meta.citation_key,...n.aliases].some(x=>x?.toLowerCase()===ref.toLowerCase()))
          return matches.length===1?<button className="link-button" onClick={()=>openEntity(matches[0])}>{children}</button>:<span className="warning" title="Missing or ambiguous reference">⚠ {children}</span>
        },
        img: ({ src, alt }) => projectFolder === undefined ? <WorkspaceImage source={src} alt={alt} documentPath={path} /> : <span>{alt}</span>,
      }}>{text.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').replace(/\[\[([^\]\n|]+)(?:\|([^\]\n]*))?\]\]/g,(_,id,label)=>'['+(label||id)+'](#entity-'+encodeURIComponent(id)+')')}</Markdown></article>}
    </div>
  </div>
}
