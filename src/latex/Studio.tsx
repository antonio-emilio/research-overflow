import {flowTex,matrixRows,tableTex,tex as scienceTex,type Science} from '../science/model'
import { useState, useEffect, useMemo, useRef, type KeyboardEvent } from 'react'
import {
  FileText,
  FolderOpen,
  Play,
  PanelLeft,
  ExternalLink,
  PanelRightClose,
  Save,
  Plus,
  ArrowRight,
  Square,
  RefreshCw,
} from 'lucide-react'
import CodeMirror from '@uiw/react-codemirror'
import { EditorView } from '@codemirror/view'
import { StreamLanguage } from '@codemirror/language'
import type { CompletionContext } from '@codemirror/autocomplete'
import { stex } from '@codemirror/legacy-modes/mode/stex'
import { usePreview } from './Preview'
import { Reader } from '../Reader'
import { call, filename, localDay, type Document, type Entry, type Paper } from '../api'
import type { Entity } from '../graph/model'
import type { Request } from '../planning/io'
import { Builder, tools, ImageAsset } from './Builder'
import {
  template,
  templates,
  scan,
  diagnostics,
  problems,
  bibKeys,
  type Metadata,
  type Details,
  type Build,
} from './model'
import './studio.css'
const tex = StreamLanguage.define(stex)
const action = <T,>(action: string, id = '', args: object = {}) =>
  call<T>('latex_action', { request: { action, id, ...args } })
type Props = {
  id: string
  initial?: string
  dark: boolean
  entries: Entry[]
  papers: Paper[]
  science?: Science
  nodes?: Map<string, Entity>
  report: (e: unknown) => void
  open: (id: string) => void
  openProject: (id?: string, title?: string, path?: string) => void
  markDirty: (v: boolean) => void
  saveRequest: number
  git: () => void
  roadmap: (id: string) => void
  snapshot: (r: Request) => void
}
type Environment = {
  runtime: string
  sandbox: boolean
  isolation: string
  tools: Record<string, { path: string; version: string; ok: boolean } | null>
}
function Setup({ report }: { report: Props['report'] }) {
  const [info, show] = useState<Environment>(),
    [busy, wait] = useState(false)
  async function probe(method = 'detect') {
    wait(true)
    try {
      const env = await action<Environment | null>(method)
      if (env) show(env)
    } catch (e) {
      report(e)
    } finally {
      wait(false)
    }
  }
  useEffect(() => {
    void probe()
  }, [])
  const install =
    'sudo apt install bubblewrap latexmk texlive-latex-base texlive-latex-recommended texlive-latex-extra texlive-fonts-recommended texlive-publishers texlive-science texlive-pictures'
  return (
    <section className="lt-card">
      <div className="lt-row">
        <h3>Local TeX environment</h3>
        <button disabled={busy} onClick={() => void probe()}>
          <RefreshCw /> Detect
        </button>
        <button disabled={busy} onClick={() => void probe('setup')}>
          Select TeX folder
        </button>
        <button disabled={busy} onClick={() => void probe('system')}>
          System
        </button>
      </div>
      {busy && <p>Checking isolated tools…</p>}
      {info && (
        <>
          <p>
            {info.runtime} · {info.isolation} {info.sandbox ? '' : 'missing'}
          </p>
          {!['pdflatex', 'lualatex', 'xelatex'].some((p) => info.tools[p]?.ok) && (
            <p className="warning">
              No working isolated compiler. Select a trusted installation or install TeX Live.
              Editing and source export remain available.
            </p>
          )}
          <div className="lt-tools">
            {Object.entries(info.tools).map(([k, v]) => (
              <span key={k} title={v?.path}>
                <strong>{k}</strong> {v ? (v.ok ? '✓ ' : 'Unavailable · ') + v.version : 'Missing'}
              </span>
            ))}
          </div>
        </>
      )}
      <details>
        <summary>Installation and security</summary>
        {info?.isolation === 'Windows AppContainer' ? (
          <p>Install TeX Live or TinyTeX. Select the trusted installation folder containing bin/windows.
          The compiler and packages must be readable by AppContainers. Only the temporary build copy
          receives write access. MiKTeX needs preinstalled packages and may require additional setup.</p>
        ) : <>
        <p>Debian / Ubuntu</p>
        <textarea readOnly value={install} />
        <button onClick={() => void navigator.clipboard.writeText(install).catch(report)}>
          Copy command
        </button>
        </>}
        <p>
          Compilation uses an isolated temporary copy, without network or shell escape. Project scripts and
          latexmk recipes are ignored. The compiler, bibliography tools and SyncTeX must be in the selected
          installation. Detection also lists optional utilities.
        </p>
      </details>
    </section>
  )
}
function Home({ entries, report, openProject }: Props) {
  const [title, name] = useState(''),
    [author, by] = useState(''),
    [kind, choose] = useState('Article'),
    [busy, wait] = useState(false)
  const [projects, list] = useState<Metadata[]>([])
  const [custom, customize] = useState('')
  const paths = entries
    .filter((e) => /^publications\/[^/]+\/manuscript\.json$/.test(e.path))
    .map((e) => e.path)
    .join('\n')
  useEffect(() => {
    let closed = false
    void Promise.all(
      (paths ? paths.split('\n') : []).map(async (path) => {
        try {
          return JSON.parse((await call<Document>('read_file', { path })).text) as Metadata
        } catch (e) {
          report(e)
        }
      }),
    ).then((items) => {
      if (!closed) list(items.filter((m): m is Metadata => !!m))
    })
    return () => {
      closed = true
    }
  }, [paths, entries, report])
  async function create(method: string) {
    wait(true)
    try {
      const initial = custom
        ? (await call<Document>('read_file', { path: custom })).text
        : template(kind, title, author)
      const id = await action<string | null>(method, '', {
        title: title.trim() || 'Imported manuscript',
        kind: method === 'create' ? kind : 'Imported',
        initial,
      })
      if (id) openProject(id, title.trim() || 'Imported manuscript')
    } catch (e) {
      report(e)
    } finally {
      wait(false)
    }
  }
  return (
    <div className="lt-home">
      <small>PUBLICATIONS / SCIENTIFIC WRITING</small>
      <h1>LaTeX Studio</h1>
      <div className="lt-cards">
        <section className="lt-card">
          <h3>New manuscript</h3>
          <input placeholder="Manuscript title" value={title} onChange={(e) => name(e.target.value)} />
          <input placeholder="Author" value={author} onChange={(e) => by(e.target.value)} />
          <select aria-label="User template" value={custom} onChange={(e) => customize(e.target.value)}>
            <option value="">Built-in template</option>
            {entries
              .filter((e) => e.path.startsWith('templates/latex/') && e.path.endsWith('.tex'))
              .map((e) => (
                <option key={e.path}>{e.path}</option>
              ))}
          </select>
          <select
            hidden={!!custom}
            aria-label="Manuscript template"
            value={kind}
            onChange={(e) => choose(e.target.value)}
          >
            {Object.keys(templates).map((t) => (
              <option key={t}>{t}</option>
            ))}
          </select>
          <div className="lt-row">
            <button
              className="primary"
              disabled={busy || !title.trim()}
              onClick={() => void create('create')}
            >
              <Plus /> Create manuscript
            </button>
            <button disabled={busy} onClick={() => void create('import')}>
              Import ZIP / TeX
            </button>
            <button disabled={busy} onClick={() => void create('folder')}>
              Import folder
            </button>
          </div>
          <small>
            Imports copy source files into the workspace. Select the root document before compiling.
          </small>
        </section>
        <section className="lt-card">
          <h3>Manuscripts · {projects.length}</h3>
          {!projects.length && <p>Create a manuscript or import your Overleaf source archive.</p>}
          {projects.map((p) => (
            <button className="item" key={p.id} onClick={() => openProject(p.id, p.title)}>
              <FileText />
              {p.title}{' '}
              <small>
                {p.status} · {p.engine}
              </small>
            </button>
          ))}
        </section>
      </div>
      <Setup report={report} />
    </div>
  )
}
export default function Studio(props: Props) {
  return props.id ? <Manuscript key={props.id} {...props} /> : <Home {...props} />
}
type Buffer = Document & { saved: string }
const editable = /\.(tex|bib|sty|cls|bst|bbl|md|txt|csv|tsv|dat|tikz|ltx|cfg|def|clo)$/i
function Manuscript({
  id,
  initial,
  dark,
  entries,
  papers,
  nodes,
  science,
  report,
  open,
  openProject,
  markDirty,
  saveRequest,
  git,
  roadmap,
  snapshot,
}: Props) {
  const [error, fail] = useState('')
  const [meta, setMeta] = useState<Metadata>(),
    revision = useRef('')
  const [files, list] = useState<string[]>([]),
    [texts, index] = useState<Record<string, string>>({})
  const [buffers, store] = useState<Record<string, Buffer>>({}),
    [file, pick] = useState(''),
    view = useRef<EditorView | undefined>(undefined)
  const [library, lib] = useState<Record<string, string>>({})
  const [suggestion, suggest] = useState('')
  const [mode, tool] = useState(''),
    [selected, selection] = useState(''),
    [sidebar, side] = useState('Files')
  const [layout, arrange] = useState('Split'),
    [font, scale] = useState(15)
  const [templateName, setTemplateName] = useState('')
  const [newFile, name] = useState(''),
    [query, search] = useState(''),
    [note, comment] = useState('')
  const [build, preview] = useState<Build>(),
    [log, output] = useState(''),
    [panel, show] = useState(''),
    [status, state] = useState('Not compiled'),
    [busy, wait] = useState(false)
  const [auto, method] = useState('Manual'),
    [delay, idle] = useState(1600),
    [timeout, limit] = useState(90),
    [memory, ram] = useState(1536)
  const [point, locate] = useState<{ page: number; x: number; y: number }>(),
    [line, jump] = useState<{ file: string; line: number }>()
  const [filter, find] = useState(''),
    [saving, lock] = useState(false)
  const run = (f: () => Promise<unknown>) => void f().catch(report)
  const token = build?.manifest.token || ''
  const doc = buffers[file],
    dirty = Object.values(buffers).some((b) => b.text !== b.saved)
  const entities = useMemo(() => [...(nodes?.values() || [])], [nodes])
  const assets = entries
    .filter((e) => /^(experiments|datasets|results|assets|figures)\//.test(e.path))
    .map((e) => e.path)
  const merged = useMemo(
    () => ({ ...texts, ...Object.fromEntries(Object.entries(buffers).map(([k, b]) => [k, b.text])) }),
    [buffers, texts],
  )
  const [indexed, reindex] = useState(merged)
  useEffect(() => {
    const timer = setTimeout(() => reindex(merged), 230)
    return () => clearTimeout(timer)
  }, [merged])
  const outline = useMemo(() => scan(indexed), [indexed])
  const issues = useMemo(() => problems(indexed), [indexed])
  const extensions = useMemo(
    () => [
      tex,
      EditorView.lineWrapping,
      EditorView.theme({ '&': { fontSize: font + 'px' } }),
      tex.data.of({
        autocomplete: (ctx: CompletionContext) => {
          const word = ctx.matchBefore(/[\\\w:.-]*/)
          if (!word || (!ctx.explicit && word.from === word.to)) return null
          const before = ctx.state.sliceDoc(Math.max(0, word.from - 40), word.from)
          const options = /\\\w*cite\w*\{[^}]*$/.test(before)
            ? Object.entries(indexed)
                .filter(([p]) => p.endsWith('.bib'))
                .flatMap(([, v]) => bibKeys(v))
            : /\\\w*ref\{[^}]*$/.test(before)
              ? outline.filter((i) => i.kind === 'label').map((i) => i.value)
              : /\\(input|include|includegraphics)\{$/.test(before)
                ? files
                : /\\begin\{$/.test(before)
                  ? [
                      'figure',
                      'table',
                      'equation',
                      'align',
                      'enumerate',
                      'itemize',
                      'abstract',
                      'algorithm',
                      'matrix',
                      'tabular',
                    ]
                  : [
                      'begin',
                      'end',
                      'chapter',
                      'section',
                      'subsection',
                      'paragraph',
                      'textbf',
                      'textit',
                      'emph',
                      'cite',
                      'ref',
                      'label',
                      'frac',
                      'sqrt',
                      'input',
                      'includegraphics',
                      'caption',
                      'usepackage',
                      'bibliography',
                      'item',
                      'footnote',
                      'url',
                      'author',
                      'title',
                      'maketitle',
                    ].map((x) => '\\' + x)
          return { from: word.from, options: options.map((label) => ({ label, type: 'keyword' })) }
        },
      }),
    ],
    [font, files, indexed, outline],
  )
  async function reload(reset = false) {
    const d = await action<Details>('inspect', id)
    const m: Metadata = JSON.parse(d.metadata.text)
    if (
      m.id !== id ||
      !Array.isArray(m.comments) ||
      !Array.isArray(m.citations) ||
      !Array.isArray(m.references)
    )
      throw Error('Invalid manuscript metadata')
    setMeta(m)
    revision.current = d.metadata.revision
    list(d.files)
    index(d.texts)
    if (reset) {
      store({})
      await openFile(initial && d.files.includes(initial) ? initial : m.main, undefined, true)
    }
  }
  useEffect(() => {
    void reload(true).catch((e) => fail(String(e)))
  }, [id])
  useEffect(() => markDirty(dirty), [dirty, markDirty])
  useEffect(() => {
    if (line?.file !== file || !doc) return
    const h = requestAnimationFrame(() => {
      const v = view.current
      if (v) {
        const pos = v.state.doc.line(Math.max(1, Math.min(line.line, v.state.doc.lines))).from
        v.dispatch({ selection: { anchor: pos }, scrollIntoView: true })
        v.focus()
        jump(undefined)
      }
    })
    return () => cancelAnimationFrame(h)
  }, [line, file, doc])
  async function openFile(p: string, n?: number, fresh = false) {
    if (editable.test(p) && (fresh || !buffers[p])) {
      const result = await action<Document>('read', id, { file: p })
      store((prev) => ({ ...prev, [p]: { ...result, saved: result.text } }))
    }
    pick(p)
    if (n) jump({ file: p, line: n })
  }
  function update(p: string, text: string) {
    store((prev) => ({ ...prev, [p]: { ...prev[p], text } }))
  }
  async function metadata(changes: Partial<Metadata>) {
    const next = { ...meta!, ...changes, modified: new Date().toISOString() }
    const rev = await action<string>('save', id, {
      file: '@metadata',
      text: JSON.stringify(next, null, 2) + '\n',
      revision: revision.current,
    })
    revision.current = rev
    setMeta(next)
  }
  async function save() {
    if (saving) throw Error('Save already in progress')
    lock(true)
    try {
      for (const [p, b] of Object.entries(buffers)) {
        if (b.saved === b.text) continue
        const rev = await action<string>('save', id, { file: p, text: b.text, revision: b.revision })
        store((prev) => ({ ...prev, [p]: { ...prev[p], revision: rev, saved: b.text } }))
      }
    } finally {
      lock(false)
    }
  }
  async function compile(draft = false) {
    if (!meta || busy) return
    wait(true)
    state('Compiling…')
    try {
      await save()
      const r = await action<Build>('compile', id, {
        main: meta.main,
        engine: meta.engine,
        draft,
        timeout,
        memory,
      })
      output(r.log)
      const count = diagnostics(r.log.split('--- ' + meta.engine + ' ---').at(-1)!).length
      state(
        (r.ok ? (count ? count + ' diagnostics' : 'Compiled') : 'Build failed') + ' · ' + r.duration + ' ms',
      )
      if (r.ok) {
        preview(r)
        locate(undefined)
        show(count ? 'Problems' : '')
      } else show('Log')
    } catch (e) {
      method('Manual')
      state(String(e))
      output(String(e))
      show('Log')
    } finally {
      wait(false)
    }
  }
  const requested = useRef(saveRequest)
  useEffect(() => {
    if (requested.current !== saveRequest) {
      requested.current = saveRequest
      run(() => (auto === 'On save' ? compile() : save()))
    }
  }, [saveRequest])
  useEffect(() => {
    if (auto !== 'On idle' || !dirty || busy || saving || mode) return
    const h = setTimeout(() => void compile(), Math.max(delay, 500))
    return () => clearTimeout(h)
  }, [buffers, dirty, auto, delay, busy, saving, mode])
  const position = () => view.current?.state.doc.lineAt(view.current.state.selection.main.head).number || 1
  function wrap(cmd: string) {
    const v = view.current
    if (!v) return
    const { from, to } = v.state.selection.main
    const str = v.state.sliceDoc(from, to)
    const value = '\\' + cmd + '{' + str + '}'
    v.dispatch({
      changes: { from, to, insert: value },
      selection: { anchor: from + value.length - (str ? 0 : 1) },
    })
    v.focus()
  }
  function builder(k: string) {
    const v = view.current
    if (!v || !doc) return
    const { from, to } = v.state.selection.main
    if (k === 'Library') {
      void Promise.all(
        entries
          .filter(
            (e) =>
              e.path.endsWith('/manuscript.json') && e.path !== 'publications/' + id + '/manuscript.json',
          )
          .map(async (e) => {
            const m: Metadata = JSON.parse((await call<Document>('read_file', { path: e.path })).text)
            return Object.entries(m.snippets || {}).map(([k, s]) => [m.title + ' / ' + k, s])
          }),
      )
        .then((pairs) => lib(Object.fromEntries(pairs.flat())))
        .catch(report)
    }
    selection(v.state.sliceDoc(from, to))
    tool(k)
  }
  function keyboard(e: KeyboardEvent) {
    if (!(e.ctrlKey || e.metaKey) || mode) return
    const key = e.key.toLowerCase()
    const picked: Record<string, string> = {
      m: 'Equation',
      t: 'Table',
      i: 'Figure',
      c: 'Cite',
      r: 'Reference',
    }
    if (key === 'enter') void compile()
    else if (e.shiftKey && picked[key]) builder(picked[key])
    else if (e.altKey && key === 'p') builder('Library')
    else if (e.shiftKey && key === 'f') side('Search')
    else if (key === 's') run(() => (auto === 'On save' ? compile() : save()))
    else if (key === 'b' || key === 'i') wrap(key === 'b' ? 'textbf' : 'textit')
    else return
    e.preventDefault()
    e.stopPropagation()
  }
  async function sync(args: object) {
    if (stale) throw Error('Recompile to synchronize your changes')
    const log = await action<string>('sync', id, { token, ...args })
    const get = (k: string) =>
      log
        .split('\n')
        .find((s) => s.startsWith(k + ':'))
        ?.slice(k.length + 1)
    if (get('Page')) {
      locate({ page: Number(get('Page')), x: Number(get('x')), y: Number(get('y')) })
      if (!pdfWindow.detached) arrange('Split')
    } else if (get('Input')) {
      const path = get('Input')!
        .replace(/^\/work\//, '')
        .replace(/(^|\/)\.\//g, '$1')
      if (!files.includes(path)) throw Error('No matching source file')
      await openFile(path, Number(get('Line')))
      if (!pdfWindow.detached) arrange('Split')
    } else throw Error('No SyncTeX match. Recompile or choose another position.')
  }
  const rootDir = meta?.main.slice(0, meta.main.lastIndexOf('/') + 1) || ''
  const bib = rootDir + 'studio-references.bib'
  async function bibliography(ids: string[]) {
    const all = [...new Set([...meta!.citations, ...ids])]
    const source = await action<string>('bib', id, { ids: all })
    const keys = bibKeys(source)
    const manual = Object.entries(merged)
      .filter(([p]) => p !== bib && p.endsWith('.bib'))
      .flatMap(([, s]) => bibKeys(s))
    if (
      keys.length !== all.length ||
      new Set(keys).size !== keys.length ||
      keys.some((k) => manual.includes(k))
    )
      throw Error('Citation key conflict. Use the existing key or resolve duplicate keys before syncing.')
    const old = files.includes(bib) ? await action<Document>('read', id, { file: bib }) : undefined
    if (
      old &&
      (old.revision !== meta!.managed || (buffers[bib]?.text !== undefined && buffers[bib].text !== old.text))
    )
      throw Error('Managed bibliography was edited. Preserve manual entries in another file before syncing.')
    const rev = await action<string>('save', id, { file: bib, text: source, revision: old?.revision })
    await metadata({ managed: rev, citations: all })
    list((prev) => [...new Set([...prev, bib])])
    index((prev) => ({ ...prev, [bib]: source }))
    if (buffers[bib]) store((prev) => ({ ...prev, [bib]: { text: source, saved: source, revision: rev } }))
  }
  async function insert(str: string, packages: string[], ids: string[], refs: string[]) {
    const v = view.current
    if (!meta || !v) return
    if (mode === 'Research' && !str) {
      await metadata({ references: [...new Set([...meta.references, ...refs])] })
      return
    }
    const main = meta.main
    const root = buffers[main] || (await action<Document>('read', id, { file: main }))
    const { from, to } = v.state.selection.main
    if (from !== to && !confirm('Replace selected source with the preview?'))
      throw Error('Selection preserved')
    const inPreamble = mode === 'Packages'
    const addition = inPreamble ? '' : str
    const next = doc.text.slice(0, from) + addition + doc.text.slice(inPreamble ? from : to)
    let content = file === main ? next : root.text
    const original = content
    const preamble = inPreamble ? str : packages.map((p) => '\\usepackage{' + p + '}').join('\n')
    if (preamble) {
      if (!content.includes('\\begin{document}'))
        throw Error('Root document needs a preamble. Disable automatic package insertion.')
      content = content.replace('\\begin{document}', () => preamble + '\n\\begin{document}')
    }
    if (ids.length && !content.includes('studio-references')) {
      if (!content.includes('\\end{document}'))
        throw Error('Configure the root file or add the bibliography manually.')
      content = content.includes('{biblatex}')
        ? content
            .replace('\\begin{document}', '\\addbibresource{studio-references.bib}\n\\begin{document}')
            .replace(
              '\\end{document}',
              (content.includes('\\printbibliography') ? '' : '\\printbibliography\n') + '\\end{document}',
            )
        : /\\bibliography\{[^}]*\}/.test(content)
          ? content.replace(
              /\\bibliography\{([^}]*)\}/,
              (_, s) => '\\bibliography{' + s + ',studio-references}',
            )
          : content.replace(
              '\\end{document}',
              (content.includes('\\bibliographystyle') ? '' : '\\bibliographystyle{plain}\n') +
                '\\bibliography{studio-references}\n\\end{document}',
            )
    }
    if (
      content !== original &&
      !confirm(
        'Apply these changes to ' +
          main +
          '?\n' +
          content
            .split('\n')
            .filter((l) => !original.split('\n').includes(l))
            .join('\n'),
      )
    )
      throw Error('Source unchanged')
    if (ids.length) await bibliography(ids)
    if (refs.length) await metadata({ references: [...new Set([...meta.references, ...refs])] })
    if (file !== main && content !== root.text)
      store((prev) => ({
        ...prev,
        [main]: { revision: root.revision, saved: prev[main]?.saved ?? root.text, text: content },
      }))
    const final = file === main ? content : next
    const cursor = Math.min(
      final.length,
      from + addition.length + Math.max(0, final.indexOf(addition, from) - from),
    )
    v.dispatch({
      changes: { from: 0, to: doc.text.length, insert: final },
      selection: { anchor: cursor },
      scrollIntoView: true,
    })
    v.focus()
  }
  async function addFile() {
    const p = newFile.trim()
    if (!p) return
    await action('save', id, { file: p, text: '' })
    name('')
    await reload()
    await openFile(p)
  }
  async function addAsset(file = '') {
    const p = await action<string | null>(file ? 'experiment' : 'asset', id, {
      file,
      dest: rootDir + (/\.(csv|tsv|dat)$/i.test(file) ? 'data' : 'figures'),
    })
    if (p) {
      await reload()
      report('Added ' + p)
    }
  }
  async function task(i: number) {
    const c = meta!.comments[i],
      key = crypto.randomUUID(),
      path = 'tasks/review-' + key + '.md'
    await call('save_file', {
      path,
      text:
        '---\nid: ' +
        key +
        '\ntitle: ' +
        JSON.stringify(c.text.slice(0, 90)) +
        '\nstatus: Todo\npriority: Medium\ndue: null\ncreated: ' +
        localDay() +
        '\n---\n\n' +
        c.text +
        '\n\n[[' +
        id +
        ']] · ' +
        c.file +
        ' (' +
        c.line +
        ')\n',
      revision: null,
      schedule: null,
    })
    await metadata({
      comments: meta!.comments.map((v, j) => (i === j ? { ...v, task: key } : v)),
      references: [...meta!.references, key],
    })
  }
  function lineText(p: string, n: number) {
    return merged[p]?.split('\n')[n - 1]
  }
  async function accept(i: number) {
    const c = meta!.comments[i]
    if (!c.suggestion || lineText(c.file, c.line) !== c.anchor || !buffers[c.file])
      throw Error('Open the original line and verify the anchor first.')
    const lines = buffers[c.file].text.split('\n')
    if (!confirm('Replace the original line?\n' + lines[c.line - 1] + '\n→ ' + c.suggestion)) return
    lines[c.line - 1] = c.suggestion
    update(c.file, lines.join('\n'))
    await metadata({ comments: meta!.comments.map((v, j) => (i === j ? { ...v, done: true } : v)) })
  }
  const pdfWindow = usePreview(
    { id, token, dark, point, status: dirty ? status + ' · Source changed' : status },
    meta?.title || 'Manuscript',
    (pos) => {
      openProject(id, meta?.title)
      run(() => sync(pos))
    },
    report,
  )
  if (!meta) return <p className="empty">{error || 'Loading manuscript…'}</p>
  const problemsLog = diagnostics(log.split('--- ' + meta.engine + ' ---').at(-1)!)
  const start = build?.manifest.created
  const stale =
    dirty ||
    (!!build &&
      (build.manifest.main !== meta.main ||
        build.manifest.engine !== meta.engine ||
        Object.entries(buffers).some(([p, b]) => build.manifest.source[p] !== b.revision)))
  const problemsList = [...issues, ...problemsLog]
  const check = [
    ...issues,
    ...(!build?.ok || stale || !status.match(/^Compiled|^\d+ diagnostics/)
      ? ['Compile current source before submission']
      : []),
    ...meta.comments.filter((c) => !c.done).map((c) => 'Open review · ' + c.text),
    ...problemsLog,
    ...(!merged[meta.main]?.match(/\\author\{[^}]+\}/) ? ['Check author metadata'] : []),
  ]
  const shortTitle = (s: string) =>
    entities.find((n) => n.id === s)?.title || papers.find((p) => p.id === s)?.title || s
  const displays = ['Split', 'Stack', 'Source', 'PDF']
  const label = (v: string) => (v === file ? 'selected' : '')
  const assetFiles = files.filter((f) => f.startsWith(rootDir)).map((f) => f.slice(rootDir.length))
  const activeContent = merged[file] || ''
  const cursorLine = () => position()
  const panelHead = (
    <div className="lt-row">
      {['Problems', 'Log', 'Review', 'Submission', 'Settings'].map((s) => (
        <button key={s} aria-pressed={panel === s} onClick={() => show(panel === s ? '' : s)}>
          {s}
          {s === 'Problems' ? ' · ' + problemsList.length : ''}
        </button>
      ))}
      <div className="spacer" />
      <button onClick={git}>Source Control</button>
      <button onClick={() => roadmap(id)}>Roadmap</button>
      <button
        disabled={dirty}
        onClick={() => snapshot({ title: meta.title, links: [id, ...meta.references, ...meta.citations] })}
      >
        Snapshot
      </button>
    </div>
  )
  return (
    <div className="lt" onKeyDownCapture={keyboard}>
      <div className="lt-row lt-head">
        <button title="Toggle explorer" onClick={() => side(sidebar ? '' : 'Files')}>
          <PanelLeft />
        </button>
        <button title="All manuscripts" onClick={() => openProject()}>
          <FolderOpen />
          {meta.title}
        </button>
        <button
          disabled={saving || busy}
          onClick={() => run(() => (auto === 'On save' ? compile() : save()))}
        >
          <Save />
          Save{dirty ? ' •' : ''}
        </button>
        {busy ? (
          <button onClick={() => run(() => action('cancel'))}>
            <Square />
            Cancel build
          </button>
        ) : (
          <button className="primary" disabled={saving} onClick={() => void compile()}>
            <Play /> Compile
          </button>
        )}
        <button disabled={busy || saving} onClick={() => void compile(true)}>
          Draft
        </button>
        <select aria-label="Automatic compilation" value={auto} onChange={(e) => method(e.target.value)}>
          {['Manual', 'On save', 'On idle'].map((v) => (
            <option key={v}>{v}</option>
          ))}
        </select>
        <button disabled={!build || pdfWindow.disabled} onClick={() => run(pdfWindow.toggle)}>
          {pdfWindow.detached ? (
            <>
              <PanelRightClose /> Dock PDF
            </>
          ) : (
            <>
              <ExternalLink /> Detach PDF
            </>
          )}
        </button>
        {!pdfWindow.detached && (
          <select aria-label="View" value={layout} onChange={(e) => arrange(e.target.value)}>
            {displays.map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>
        )}
        <button
          disabled={!build || !doc || !!stale}
          title="SyncTeX from cursor"
          onClick={() => run(() => sync({ file, line: position() }))}
        >
          PDF <ArrowRight />
        </button>
        <select
          aria-label="Export manuscript"
          value=""
          onChange={(e) => {
            const profile = e.target.value
            run(async () => {
              if (dirty) throw Error('Save your files before export')
              const path = await action<string>('export', id, { profile, token })
              if (path) report('Exported ' + path)
            })
          }}
        >
          <option value="">Export</option>
          <option value="source">Overleaf ZIP</option>
          <option value="full">Full source ZIP</option>
          <option value="pdf" disabled={!token}>
            Last PDF
          </option>
          <option value="submission" disabled={!token}>
            Submission ZIP
          </option>
        </select>
      </div>
      <div className="lt-row lt-actions">
        {Object.entries({
          B: 'textbf',
          I: 'textit',
          U: 'underline',
          Section: 'section',
          Subsection: 'subsection',
          Footnote: 'footnote',
        }).map(([s, cmd]) => (
          <button disabled={!doc} key={s} title={cmd} onClick={() => wrap(cmd)}>
            {s}
          </button>
        ))}
        {tools.map((k) => (
          <button key={k} disabled={!doc} onClick={() => builder(k)}>
            {k}
          </button>
        ))}
      </div>
      <div className="lt-work">
        {sidebar && (
          <aside>
            <select value={sidebar} onChange={(e) => side(e.target.value)}>
              {['Files', 'Outline', 'Search', 'Linked research'].map((s) => (
                <option key={s}>{s}</option>
              ))}
            </select>
            {sidebar === 'Files' && (
              <>
                <small>Root document</small>
                <select
                  aria-label="Root document"
                  value={meta.main}
                  onChange={(e) => run(() => metadata({ main: e.target.value }))}
                >
                  {files
                    .filter((p) => p.endsWith('.tex'))
                    .map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                </select>
                <select
                  aria-label="Compiler"
                  value={meta.engine}
                  onChange={(e) => run(() => metadata({ engine: e.target.value }))}
                >
                  {['pdflatex', 'xelatex', 'lualatex'].map((p) => (
                    <option key={p}>{p}</option>
                  ))}
                </select>
                <form
                  className="lt-row"
                  onSubmit={(e) => {
                    e.preventDefault()
                    run(addFile)
                  }}
                >
                  <input
                    placeholder="sections/new.tex"
                    value={newFile}
                    onChange={(e) => name(e.target.value)}
                  />
                  <button title="Create file">
                    <Plus />
                  </button>
                </form>
                <div className="lt-row">
                  <button onClick={() => run(() => addAsset())}>Import asset</button>
                  <button
                    title="Reload from disk"
                    onClick={() => {
                      if (!dirty || confirm('Discard unsaved buffers and reload?')) run(() => reload(true))
                    }}
                  >
                    <RefreshCw />
                  </button>
                </div>
                {assets.length > 0 && (
                  <select
                    aria-label="Copy research asset"
                    value=""
                    onChange={(e) => {
                      const f = e.target.value
                      run(() => addAsset(f))
                    }}
                  >
                    <option value="">Copy research asset</option>
                    {assets.map((p) => (
                      <option key={p}>{p}</option>
                    ))}
                  </select>
                )}
                {files.map((p) => (
                  <button
                    className={'item ' + label(p)}
                    key={p}
                    title={p}
                    onClick={() => run(() => openFile(p))}
                  >
                    {p}
                  </button>
                ))}
              </>
            )}
            {sidebar === 'Outline' &&
              outline
                .filter((i) => /section|chapter|input|include|label/.test(i.kind))
                .map((i, k) => (
                  <button className="item" key={k} onClick={() => run(() => openFile(i.file, i.line))}>
                    {i.kind} · {i.value}
                  </button>
                ))}
            {sidebar === 'Search' && (
              <>
                <input
                  autoFocus
                  placeholder="Search project"
                  value={query}
                  onChange={(e) => search(e.target.value)}
                />
                {query &&
                  Object.entries(merged)
                    .flatMap(([p, t]) =>
                      t.split('\n').flatMap((l, i) =>
                        l.toLowerCase().includes(query.toLowerCase())
                          ? [
                              <button
                                className="item"
                                key={p + ':' + i}
                                onClick={() => run(() => openFile(p, i + 1))}
                              >
                                {p} ({i + 1}) · {l.slice(0, 100)}
                              </button>,
                            ]
                          : [],
                      ),
                    )
                    .slice(0, 150)}
              </>
            )}
            {sidebar === 'Linked research' && (
              <>
                {science&&<details><summary>Insert evidence and synthesis</summary>
                  {science.entities.filter(n=>['claim','conclusion','evidence'].includes(n.type)).map(n=><button key={n.id} onClick={()=>run(()=>insert(scienceTex(n.title),[],[],[n.id]))}>Insert {n.type} · {n.title}</button>)}
                  {science.matrices.map(m=><button key={m.id} onClick={()=>run(()=>insert(tableTex(matrixRows(m,papers)),[],[],[m.id]))}>Table · {m.title}</button>)}
                  {science.reviews.map(r=><button key={r.id} onClick={()=>run(()=>insert(flowTex(r),[],[],[r.id]))}>Review figure · {r.title}</button>)}
                </details>}
                <button onClick={() => builder('Research')}>Add relationships</button>
                <button disabled={!meta.citations.length} onClick={() => run(() => bibliography([]))}>
                  Sync references
                </button>
                {[...meta.citations, ...meta.references].map((s, i) => (
                  <button className="item" key={i} onClick={() => open(s)}>
                    {shortTitle(s)}
                  </button>
                ))}
                {outline
                  .filter((i) => i.kind.startsWith('cite'))
                  .map((v, i) => (
                    <button
                      className="item"
                      key={i}
                      onClick={() => {
                        const p = papers.find((p) => p.citation_key === v.value)
                        if (p) open(p.id)
                        else report('Manual entry · ' + v.value)
                      }}
                    >
                      {v.value} · {v.file}:{v.line}
                    </button>
                  ))}
              </>
            )}
          </aside>
        )}
        <div className={'lt-pages ' + (pdfWindow.detached ? 'Source' : layout)}>
          <section hidden={!pdfWindow.detached && layout === 'PDF'} className="lt-editor">
            <div className="lt-tabs">
              {Object.keys(buffers).map((k) => (
                <button className={label(k)} key={k} onClick={() => pick(k)}>
                  {filename(k)}
                  {buffers[k].text !== buffers[k].saved ? ' •' : ''}
                </button>
              ))}
            </div>
            {doc ? (
              <CodeMirror
                key={file}
                value={doc.text}
                theme={dark ? 'dark' : 'light'}
                height="100%"
                extensions={extensions}
                onCreateEditor={(v) => {
                  view.current = v
                  if (!line && file === meta.main) {
                    const pos = doc.text.indexOf('\\begin{document}')
                    if (pos >= 0) {
                      const intro = doc.text.indexOf('\\section{Introduction}', pos)
                      const cursor = intro < 0 ? pos + 16 : intro + 22
                      requestAnimationFrame(() => {
                        if (view.current === v && v.state.selection.main.head === 0)
                          v.dispatch({ selection: { anchor: Math.min(cursor, v.state.doc.length) } })
                      })
                    }
                  }
                }}
                onChange={(text) => update(file, text)}
                basicSetup={{
                  lineNumbers: true,
                  foldGutter: true,
                  autocompletion: true,
                  highlightActiveLine: true,
                }}
              />
            ) : (
              <ImageAsset id={id} file={file} />
            )}
            <small>
              {file} · UTF-8 · {activeContent.trim().split(/\s+/).filter(Boolean).length} tokens
            </small>
          </section>
          {!pdfWindow.detached && (
            <section hidden={layout === 'Source'} className="lt-pdf">
              {build ? (
                <Reader
                  compiled={{
                    id,
                    token,
                    initial: pdfWindow.initial,
                    remember: pdfWindow.remember,
                    point,
                    reverse: (page, x, y) => run(() => sync({ page, x, y })),
                  }}
                  path={id}
                  graph={() => {}}
                  connections={() => 0}
                  report={report}
                />
              ) : (
                <div className="empty">
                  <FileText />
                  <h3>PDF preview</h3>Compile to preview this manuscript.
                  <p>
                    Ctrl+Enter · Compile
                    <br />
                    Double-click PDF · Locate source
                  </p>
                  <button onClick={() => show('Settings')}>Compiler setup</button>
                </div>
              )}
            </section>
          )}
        </div>
      </div>
      {panelHead}
      {panel && (
        <section className="lt-bottom">
          {panel === 'Log' && (
            <>
              <input
                placeholder="Filter compiler output"
                value={filter}
                onChange={(e) => find(e.target.value)}
              />
              <button onClick={() => void navigator.clipboard.writeText(log).catch(report)}>Copy log</button>
              <pre>
                {log
                  .split('\n')
                  .filter((l) => l.toLowerCase().includes(filter.toLowerCase()))
                  .join('\n')}
              </pre>
            </>
          )}
          {panel === 'Problems' && (
            <>
              {!problemsList.length && <p>No issues detected in the indexed sources or current log.</p>}
              {problemsList.slice(0, 400).map((l, i) => {
                const m = l.match(/^(?:\.\/)?(.+?\.tex):(\d+):/)
                return (
                  <button
                    className="item"
                    key={i}
                    onClick={() => {
                      if (m && files.includes(rootDir + m[1]))
                        run(() => openFile(rootDir + m[1], Number(m[2])))
                      else show('Log')
                    }}
                  >
                    {l}
                    {/undefined control/i.test(l)
                      ? ' · Check spelling and required packages.'
                      : /not found/i.test(l)
                        ? ' · Check the file path or install the missing package.'
                        : ''}
                  </button>
                )
              })}
            </>
          )}
          {panel === 'Settings' && (
            <>
              <div className="lt-row">
                <label>
                  Idle ms <input type="number" value={delay} onChange={(e) => idle(+e.target.value)} />
                </label>
                <label>
                  Timeout s{' '}
                  <input
                    type="number"
                    min="5"
                    max="300"
                    value={timeout}
                    onChange={(e) => limit(+e.target.value)}
                  />
                </label>
                <label>
                  Memory MiB <input type="number" value={memory} onChange={(e) => ram(+e.target.value)} />
                </label>
                <label>
                  Font{' '}
                  <input
                    type="range"
                    min="11"
                    max="28"
                    value={font}
                    onChange={(e) => scale(+e.target.value)}
                  />
                </label>
              </div>
              <form
                className="lt-row"
                onSubmit={(e) => {
                  e.preventDefault()
                  const d = new FormData(e.currentTarget)
                  run(() =>
                    metadata({
                      title: String(d.get('title')),
                      description: String(d.get('description')),
                      tags: String(d.get('tags'))
                        .split(',')
                        .map((t) => t.trim())
                        .filter(Boolean),
                      status: String(d.get('status')),
                    }),
                  )
                }}
              >
                <input required name="title" defaultValue={meta.title} />
                <input placeholder="Description" name="description" defaultValue={meta.description} />
                <input placeholder="Tags" name="tags" defaultValue={meta.tags?.join(', ')} />
                <input name="status" defaultValue={meta.status} />
                <button>Save details</button>
              </form>
              <form
                className="lt-row"
                onSubmit={(e) => {
                  e.preventDefault()
                  run(async () => {
                    await action('template', id, { file: templateName, text: merged[meta.main] })
                    setTemplateName('')
                    report('Saved root source under templates/latex')
                  })
                }}
              >
                <input
                  placeholder="Single-file template name"
                  value={templateName}
                  onChange={(e) => setTemplateName(e.target.value)}
                />
                <button disabled={!templateName || !merged[meta.main]}>Save root as template</button>
              </form>
              <Setup report={report} />
            </>
          )}
          {panel === 'Review' && (
            <>
              <div className="lt-row">
                <input
                  placeholder="Comment at cursor"
                  value={note}
                  onChange={(e) => comment(e.target.value)}
                />
                <input
                  placeholder="Optional replacement line"
                  value={suggestion}
                  onChange={(e) => suggest(e.target.value)}
                />
                <button
                  disabled={!note.trim() || !doc}
                  onClick={() =>
                    run(async () => {
                      await metadata({
                        comments: [
                          ...meta.comments,
                          {
                            file,
                            line: cursorLine(),
                            text: note,
                            anchor: lineText(file, cursorLine()),
                            suggestion,
                            done: false,
                          },
                        ],
                      })
                      comment('')
                      suggest('')
                    })
                  }
                >
                  Add comment
                </button>
              </div>
              {meta.comments.map((c, i) => (
                <div key={i} className="lt-row">
                  <button onClick={() => run(() => openFile(c.file, c.line))}>
                    {c.file}:{c.line}
                  </button>
                  <span>{c.text}</span>
                  {!c.done && c.anchor !== undefined && lineText(c.file, c.line) !== c.anchor && (
                    <strong>Anchor changed</strong>
                  )}
                  {!c.done && c.suggestion && (
                    <>
                      <code>
                        {c.anchor} → {c.suggestion}
                      </code>
                      <button
                        disabled={!buffers[c.file] || c.anchor !== lineText(c.file, c.line)}
                        onClick={() => run(() => accept(i))}
                      >
                        Apply to editor
                      </button>
                    </>
                  )}
                  <button
                    onClick={() =>
                      run(() =>
                        metadata({
                          comments: meta.comments.map((v, j) => (i === j ? { ...v, done: !v.done } : v)),
                        }),
                      )
                    }
                  >
                    {c.done ? 'Reopen' : 'Resolve'}
                  </button>
                  {c.task ? (
                    <button onClick={() => open(c.task!)}>Open task</button>
                  ) : (
                    <button onClick={() => run(() => task(i))}>Create task</button>
                  )}
                </div>
              ))}
            </>
          )}
          {panel === 'Submission' && (
            <>
              <div className="lt-row">
                <button
                  disabled={!build || !!stale}
                  onClick={() =>
                    run(async () => {
                      const p = await action<string>('preserve', id, { token })
                      report('Preserved ' + p)
                    })
                  }
                >
                  Preserve PDF and build record
                </button>
                <span>
                  Review authors, acknowledgments and PDF metadata manually for anonymous submission.
                </span>
              </div>
              {check.map((s, i) => (
                <p key={i}>{s}</p>
              ))}
              {!check.length && <p>Local checks passed. Verify your venue requirements before submission.</p>}
            </>
          )}
        </section>
      )}
      <div className="lt-status">
        {meta.engine} · {meta.main} · {status}
        {start ? ' · Last PDF ' + new Date(start * 1000).toLocaleTimeString() : ''}
        {stale ? ' · Source changed' : ''}
      </div>
      {mode && (
        <Builder
          mode={mode}
          rootDir={rootDir}
          meta={{ ...meta, snippets: { ...library, ...meta.snippets } }}
          files={assetFiles}
          texts={merged}
          papers={papers}
          entities={entities}
          selected={selected}
          assets={assets}
          close={() => tool('')}
          open={(s) => {
            tool('')
            open(s)
          }}
          load={async (p) =>
            assets.includes(p)
              ? (await call<Document>('read_file', { path: p })).text
              : (await action<Document>('read', id, { file: rootDir + p })).text
          }
          insert={insert}
          save={(key, s) => metadata({ snippets: { ...meta.snippets, [key]: s } })}
        />
      )}
    </div>
  )
}
