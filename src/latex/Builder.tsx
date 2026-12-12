import { useState, useEffect, useRef } from 'react'
import katex from 'katex'
import 'katex/dist/katex.min.css'
import { call, type Paper } from '../api'
import {
  nextLabel,
  parseTable,
  grid,
  table,
  plot,
  parseData,
  esc,
  scan,
  snippets,
  type Metadata,
} from './model'
import type { Entity } from '../graph/model'
export const tools = [
  'Table',
  'Figure',
  'Equation',
  'Algorithm',
  'Plot',
  'Cite',
  'Reference',
  'Library',
  'Packages',
  'Research',
]
export function ImageAsset({ id, file }: { id: string; file: string }) {
  const [url, set] = useState('')
  useEffect(() => {
    let stop = false,
      url = ''
    set('')
    if (/\.(png|jpg|jpeg|webp)$/.test(file))
      void call<ArrayBuffer>('latex_binary', { id, file })
        .then((b) => {
          if (!stop) {
            url = URL.createObjectURL(new Blob([b]))
            set(url)
          }
        })
        .catch(() => {})
    return () => {
      stop = true
      if (url) URL.revokeObjectURL(url)
    }
  }, [file, id])
  return url ? <img alt={file} src={url} /> : <small>{file}</small>
}
type Props = {
  mode: string
  rootDir: string
  meta: Metadata
  files: string[]
  texts: Record<string, string>
  papers: Paper[]
  entities: Entity[]
  selected: string
  assets: string[]
  close: () => void
  open: (id: string) => void
  load: (path: string) => Promise<string>
  insert: (text: string, packages: string[], ids: string[], refs: string[]) => Promise<void>
  save: (name: string, text: string) => Promise<void>
}
export function Builder({
  mode,
  rootDir,
  files,
  meta,
  texts,
  papers,
  entities,
  selected,
  assets,
  close,
  open,
  load,
  insert,
  save,
}: Props) {
  const parsed = mode === 'Table' ? parseTable(selected) : undefined
  const unsupported = mode === 'Table' && selected.includes('\\begin{') && !parsed
  const [data, rows] = useState(
    parsed?.data ??
      (mode === 'Equation'
        ? [
            ['a', 'b'],
            ['c', 'd'],
          ]
        : [
            ['Method', 'Score'],
            ['', ''],
            ['', ''],
          ]),
  )
  const [caption, describe] = useState(parsed?.caption || ''),
    [label, key] = useState(
      () =>
        parsed?.label ||
        nextLabel(
          (
            { Table: 'tab', Figure: 'fig', Equation: 'eq', Algorithm: 'alg', Plot: 'fig' } as Record<
              string,
              string
            >
          )[mode],
          texts,
        ),
    )
  const [align, format] = useState(parsed?.align || 'lr'),
    [raw, latex] = useState(!!parsed),
    [wide, span] = useState(!!parsed?.wide)
  const [code, write] = useState(selected),
    [matrix, brackets] = useState('bmatrix'),
    [env, environment] = useState('equation')
  const [source, from] = useState(''),
    [figures, choose] = useState<string[]>([]),
    [width, size] = useState(90)
  const [x, setX] = useState(0),
    [y, setY] = useState(1),
    [style, draw] = useState('mark=*')
  const [quotation, quote] = useState('')
  const [ids, cite] = useState<string[]>([]),
    [refs, link] = useState<string[]>([]),
    [cmd, command] = useState(mode === 'Cite' ? 'cite' : 'ref')
  const [query, search] = useState(''),
    [name, title] = useState(''),
    [error, warn] = useState(''),
    [busy, wait] = useState(false)
  const [pkgs, packages] = useState<string[]>([]),
    [edited, edit] = useState<string>()
  const input = useRef<HTMLTextAreaElement>(null)
  const update = (next: string[][]) => {
    rows(next)
    format('l' + 'r'.repeat(next[0].length - 1))
    setX(0)
    setY(next[0].length > 1 ? 1 : 0)
  }
  function paste(text: string) {
    try {
      update(parseData(text))
      warn('')
    } catch (e) {
      warn(String(e))
    }
  }
  function symbol(v: string) {
    const el = input.current
    const start = el?.selectionStart ?? code.length
    write(code.slice(0, start) + v + code.slice(el?.selectionEnd ?? start))
    requestAnimationFrame(() => {
      el?.focus()
      el?.setSelectionRange(start + v.length, start + v.length)
    })
  }
  const toggle = (list: string[], v: string) =>
    list.includes(v) ? list.filter((i) => i !== v) : [...list, v]
  const match = (s: string) => s.toLowerCase().includes(query.toLowerCase())
  const select = (v: string, fn: (v: string) => void, options: string[]) => (
    <select value={v} onChange={(e) => fn(e.target.value)}>
      {options.map((o) => (
        <option key={o}>{o}</option>
      ))}
    </select>
  )
  const searchBar = (
    <input type="search" placeholder="Search" value={query} onChange={(e) => search(e.target.value)} />
  )
  const toolsGrid = (
    <>
      <div className="lt-row">
        <button onClick={() => rows([...data, data[0].map(() => '')])}>+ Row</button>
        <button disabled={data.length === 1} onClick={() => rows(data.slice(0, -1))}>
          − Row
        </button>
        <button onClick={() => update(data.map((r) => [...r, '']))}>+ Column</button>
        <button disabled={data[0].length === 1} onClick={() => update(data.map((r) => r.slice(0, -1)))}>
          − Column
        </button>
        <button onClick={() => update(data[0].map((_, j) => data.map((r) => r[j])))}>Transpose</button>
      </div>
      <div className="lt-grid">
        <table>
          <tbody>
            {data.map((r, i) => (
              <tr key={i}>
                {r.map((v, j) => (
                  <td key={j}>
                    <input
                      aria-label={`Cell ${i + 1}, ${j + 1}`}
                      value={v}
                      onChange={(e) =>
                        rows(
                          data.map((r, a) => (i === a ? r.map((s, b) => (j === b ? e.target.value : s)) : r)),
                        )
                      }
                      onPaste={(e) => {
                        const s = e.clipboardData.getData('text')
                        if (/[\t\n]/.test(s)) {
                          e.preventDefault()
                          paste(s)
                        }
                      }}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
  const fig = mode === 'Figure',
    math = mode === 'Equation',
    chart = mode === 'Plot',
    tab = mode === 'Table'
  const col = (v: number, fn: (n: number) => void) => (
    <select value={v} onChange={(e) => fn(+e.target.value)}>
      {data[0].map((s, i) => (
        <option value={i} key={i}>
          {s}
        </option>
      ))}
    </select>
  )
  const chartCode = chart ? plot(data, x, y, style) : ''
  const body = chart
    ? chartCode
    : figures
        .map((p, i) => {
          const graphic = `\\includegraphics[width=${figures.length > 1 ? '1' : width / 100}\\linewidth]{${p}}`
          return figures.length > 1
            ? `\\begin{subfigure}{${(width / 100 / figures.length).toFixed(3)}\\linewidth}\n${graphic}\n\\caption{${esc(p.split('/').at(-1)!)}}\n\\end{subfigure}`
            : graphic
        })
        .join('\\hfill\n')
  const prov = source ? '% Data source ' + source.replace(/[\n\r]/g, ' ') + '\n' : ''
  const eq =
    env === 'inline'
      ? '$' + code + '$'
      : `\\begin{${env}}\n${code}\n${env.endsWith('*') ? '' : '\\label{' + label + '}\n'}\\end{${env}}`
  const float = wide ? 'figure*' : 'figure'
  const generated = tab
    ? prov + table(data, caption, label, align, raw, wide)
    : fig || chart
      ? body
        ? prov +
          `\\begin{${float}}[htbp]\n\\centering\n${body}\n\\caption{${esc(caption)}}\n\\label{${label}}\n\\end{${float}}`
        : ''
      : math
        ? eq
        : mode === 'Algorithm'
          ? `\\begin{algorithm}
\\caption{${esc(caption)}}\\label{${label}}
\\begin{algorithmic}[1]
${code}
\\end{algorithmic}
\\end{algorithm}`
          : mode === 'Cite'
            ? ids.length
              ? (quotation ? '\\begin{quote}' + esc(quotation) + '\\end{quote}\n' : '') +
                '\\' +
                cmd +
                '{' +
                ids.map((id) => papers.find((p) => p.id === id)?.citation_key).join(',') +
                '}'
              : ''
            : mode === 'Packages'
              ? pkgs.map((p) => '\\usepackage{' + p + '}').join('\n')
              : code
  const needs = tab
    ? ['booktabs']
    : chart
      ? ['pgfplots']
      : fig
        ? figures.length > 1
          ? ['graphicx', 'subcaption']
          : ['graphicx']
        : math
          ? ['amsmath', 'amssymb']
          : mode === 'Algorithm'
            ? ['algorithm', 'algpseudocode']
            : code.includes('circuitikz')
              ? ['circuitikz']
              : code.includes('tikzpicture')
                ? ['tikz']
                : []
  const existing = scan(texts)
  const missing = needs.filter((p) => !existing.some((i) => i.kind === 'usepackage' && i.value === p))
  const result = unsupported ? selected : (edited ?? generated)
  const [withPackages, include] = useState(true)

  const [filter, setFilter] = useState('')
  const [sort, setSort] = useState('Name')
  const references = existing.filter((i) => i.kind === 'label' && match(i.value))
  const plotPoints = chartCode ? data.slice(1).map((r) => [Number(r[x]), Number(r[y])]) : []
  const axis = (i: number, v: number) => {
    const ns = plotPoints.map((p) => p[i])
    return (v - Math.min(...ns)) / (Math.max(...ns) - Math.min(...ns) || 1)
  }
  return (
    <div className="lt-cover">
      <section role="dialog" className="lt-builder">
        <div className="lt-row">
          <h2>{mode}</h2>
          <div className="spacer" />
          <button onClick={close}>Cancel</button>
          <button
            className="primary"
            disabled={unsupported || busy || (!result && mode !== 'Research')}
            onClick={async () => {
              wait(true)
              try {
                await insert(
                  result,
                  withPackages ? missing : [],
                  ids,
                  source && assets.includes(source) ? [...refs, source] : refs,
                )
                close()
              } catch (e) {
                warn(String(e))
              } finally {
                wait(false)
              }
            }}
          >
            {mode === 'Research' ? 'Link to manuscript' : 'Insert source'}
          </button>
        </div>
        {unsupported && (
          <p role="alert">
            This selection uses unsupported table syntax. Edit the original source directly or deselect it to
            insert a separate table.
          </p>
        )}
        {parsed && (
          <small>Editing a selected booktabs table. Check the source before replacing the selection.</small>
        )}
        <div className="lt-builder-grid">
          <div>
            {(tab || fig || chart || mode === 'Algorithm') && (
              <label>
                Caption
                <input value={caption} onChange={(e) => describe(e.target.value)} />
              </label>
            )}
            {(tab || fig || chart || mode === 'Algorithm' || math) && (
              <label>
                Label
                <input value={label} onChange={(e) => key(e.target.value)} />
              </label>
            )}
            {(tab || fig || chart) && (
              <label>
                <input type="checkbox" checked={wide} onChange={() => span(!wide)} /> Span columns
              </label>
            )}
            {(tab || chart) && (
              <>
                <label>
                  Experiment or project data
                  <select
                    value={source}
                    onChange={(e) => {
                      const p = e.target.value
                      from(p)
                      if (p)
                        void load(p)
                          .then(paste)
                          .catch((e) => warn(String(e)))
                    }}
                  >
                    <option value="">Manual grid</option>
                    {[...files, ...assets]
                      .filter((p) => /\.(csv|tsv|dat)$/i.test(p))
                      .map((p) => (
                        <option key={p}>{p}</option>
                      ))}
                  </select>
                </label>
                <label>
                  CSV / TSV
                  <input
                    type="file"
                    accept=".csv,.tsv"
                    onChange={(e) => void e.target.files?.[0]?.text().then(paste)}
                  />
                </label>
                <small>Paste a spreadsheet into any cell to replace this grid.</small>
                {toolsGrid}
              </>
            )}
            {tab && (
              <>
                <label>
                  Column alignment
                  <input value={align} onChange={(e) => format(e.target.value)} />
                </label>
                <label>
                  <input type="checkbox" checked={raw} onChange={() => latex(!raw)} /> Cells contain TeX
                </label>
              </>
            )}
            {chart && (
              <>
                <small>Approximate data preview. The compiled PDF shows the actual PGFPlots axes.</small>
                <div className="lt-row">
                  X {col(x, setX)} Y {col(y, setY)}{' '}
                  {select(style, draw, ['mark=*', 'only marks', 'ybar', 'smooth,mark=*'])}
                </div>
                {!chartCode ? (
                  <p>Select two numeric columns. Missing values must be resolved first.</p>
                ) : (
                  <svg className="lt-chart" viewBox="0 0 320 160">
                    <path d="M10 10 V150 H310" fill="none" stroke="currentColor" />
                    {style.includes('mark=') && (
                      <polyline
                        fill="none"
                        stroke="currentColor"
                        points={plotPoints
                          .map((p) => [15 + axis(0, p[0]) * 290, 140 - axis(1, p[1]) * 130].join(','))
                          .join(' ')}
                      />
                    )}
                    {plotPoints.map((p, i) =>
                      style === 'ybar' ? (
                        <rect
                          key={i}
                          x={10 + axis(0, p[0]) * 290}
                          y={140 - axis(1, p[1]) * 130}
                          height={10 + axis(1, p[1]) * 130}
                          width={10}
                          fill="currentColor"
                        />
                      ) : (
                        <circle
                          key={i}
                          cx={15 + axis(0, p[0]) * 290}
                          cy={140 - axis(1, p[1]) * 130}
                          r="3"
                          fill="currentColor"
                        />
                      ),
                    )}
                  </svg>
                )}
              </>
            )}
            {fig && (
              <>
                <label>
                  Width {width}%
                  <input
                    type="range"
                    min={10}
                    max={100}
                    value={width}
                    onChange={(e) => size(+e.target.value)}
                  />
                </label>
                <p>Select one or more images. Use Import asset in the explorer to add files.</p>
                {files
                  .filter((f) => /\.(png|pdf|jpg|jpeg|eps)$/i.test(f))
                  .map((f) => (
                    <label key={f}>
                      <input
                        type="checkbox"
                        checked={figures.includes(f)}
                        onChange={() => choose(toggle(figures, f))}
                      />
                      {f}
                    </label>
                  ))}
                <div className="lt-row">
                  {figures.map((f) => (
                    <ImageAsset key={f} id={meta.id} file={rootDir + f} />
                  ))}
                </div>
              </>
            )}
            {math && (
              <>
                {select(env, environment, [
                  'equation',
                  'equation*',
                  'align',
                  'align*',
                  'gather',
                  'multline',
                  'inline',
                ])}
                <div className="lt-row">
                  {[
                    '\\frac{a}{b}',
                    '\\sqrt{x}',
                    'x^{n}',
                    'x_i',
                    '\\sum_{i=1}^n',
                    '\\int_a^b',
                    '\\lim_{x\\to 0}',
                    '\\infty',
                    '\\partial',
                    '\\nabla',
                    '\\times',
                    '\\cdot',
                    '\\pm',
                    '\\leq',
                    '\\geq',
                    '\\neq',
                    '\\approx',
                    '\\in',
                    '\\forall',
                    '\\rightarrow',
                    '\\alpha',
                    '\\beta',
                    '\\gamma',
                    '\\delta',
                    '\\sigma',
                    '\\mu',
                    '\\pi',
                    '\\theta',
                    '\\lambda',
                    '\\omega',
                    '\\mathbb{R}',
                  ].map((s) => (
                    <button
                      key={s}
                      title={s}
                      onClick={() => symbol(s + ' ')}
                      dangerouslySetInnerHTML={{ __html: katex.renderToString(s) }}
                    />
                  ))}
                </div>
                <textarea
                  aria-label="Equation source"
                  ref={input}
                  value={code}
                  onChange={(e) => write(e.target.value)}
                />
                <div
                  className="lt-math"
                  dangerouslySetInnerHTML={{
                    __html: katex.renderToString(code, {
                      throwOnError: false,
                      displayMode: true,
                      trust: false,
                      maxSize: 12,
                    }),
                  }}
                />
                {toolsGrid}
                <div className="lt-row">
                  {select(matrix, brackets, ['bmatrix', 'matrix', 'pmatrix', 'vmatrix', 'Vmatrix', 'cases'])}
                  <button
                    onClick={() =>
                      symbol('\\begin{' + matrix + '}\n' + grid(data, true) + '\n\\end{' + matrix + '}')
                    }
                  >
                    Add matrix
                  </button>
                </div>
              </>
            )}
            {mode === 'Algorithm' && (
              <>
                <div className="lt-row">
                  {[
                    'Require Input',
                    'Ensure Output',
                    'State $x \\gets 0$',
                    'For{$i=1,\\ldots,n$}\n\\State $x \\gets x+i$\n\\EndFor',
                    'If{$x>0$}\n\\State Update\n\\Else\n\\State Stop\n\\EndIf',
                    'While{condition}\n\\State Update\n\\EndWhile',
                    'State \\Return $x$',
                    'Comment{Note}',
                  ].map((s) => (
                    <button key={s} onClick={() => symbol('\\' + s + '\n')}>
                      {s.split(/[\s{]/)[0]}
                    </button>
                  ))}
                </div>
                <textarea ref={input} value={code} onChange={(e) => write(e.target.value)} />
              </>
            )}
            {mode === 'Cite' && (
              <>
                {searchBar}
                <div className="lt-row">
                  {select(cmd, command, [
                    'cite',
                    'citep',
                    'citet',
                    'autocite',
                    'parencite',
                    'textcite',
                    'nocite',
                  ])}
                  {select(sort, setSort, ['Name', 'Year'])}
                  <input value={filter} placeholder="Tag" onChange={(e) => setFilter(e.target.value)} />
                </div>
                {entities
                  .filter((n) => n.type === 'quotation' && n.parent && ids.includes(n.parent))
                  .map((n) => (
                    <button className="item" key={n.id} onClick={() => quote(n.description.split(' · ')[0])}>
                      Quote · {n.title}
                    </button>
                  ))}
                {quotation && <button onClick={() => quote('')}>Remove quotation</button>}
                {papers
                  .filter(
                    (p) =>
                      match([p.title, p.citation_key, p.doi, p.authors, p.year, p.tags].join(' ')) &&
                      (!filter || p.tags.includes(filter)),
                  )
                  .sort((a, b) =>
                    sort === 'Year' ? (b.year || 0) - (a.year || 0) : a.title.localeCompare(b.title),
                  )
                  .slice(0, 120)
                  .map((p) => (
                    <div className="lt-pick" key={p.id}>
                      <label>
                        <input
                          type="checkbox"
                          checked={ids.includes(p.id)}
                          onChange={() => cite(toggle(ids, p.id))}
                        />
                        {p.title} · {p.year}{' '}
                        <small>
                          {p.citation_key} · {p.authors.join(', ')}
                        </small>
                      </label>
                      <button onClick={() => open(p.id)}>Paper</button>
                    </div>
                  ))}
              </>
            )}
            {mode === 'Reference' && (
              <>
                {searchBar}
                {select(cmd, command, ['ref', 'eqref', 'pageref', 'autoref'])}
                {references.map((v, i) => (
                  <button key={i} className="item" onClick={() => write('\\' + cmd + '{' + v.value + '}')}>
                    {v.value} · {v.file} ({v.line})
                  </button>
                ))}
              </>
            )}
            {mode === 'Research' && (
              <>
                {searchBar}
                {entities
                  .filter((n) => n.id !== meta.id && match(n.title + ' ' + n.type))
                  .slice(0, 100)
                  .map((n) => (
                    <div key={n.id} className="lt-pick">
                      <label>
                        <input
                          type="checkbox"
                          checked={refs.includes(n.id)}
                          onChange={() => link(toggle(refs, n.id))}
                        />
                        {n.type} · {n.title}
                      </label>
                      <button onClick={() => write(esc(n.description))}>Use text</button>
                    </div>
                  ))}
              </>
            )}
            {mode === 'Library' && (
              <>
                {searchBar}
                {Object.entries({ ...snippets, ...meta.snippets })
                  .filter(([s]) => match(s))
                  .map(([s, v]) => (
                    <button className="item" key={s} onClick={() => write(v)}>
                      {s}
                    </button>
                  ))}
              </>
            )}
            {mode === 'Packages' && (
              <>
                {searchBar}
                {[
                  'amsmath',
                  'amssymb',
                  'graphicx',
                  'booktabs',
                  'multirow',
                  'tabularx',
                  'longtable',
                  'subcaption',
                  'algorithm',
                  'algpseudocode',
                  'pgfplots',
                  'tikz',
                  'circuitikz',
                  'hyperref',
                  'geometry',
                  'siunitx',
                  'listings',
                  'biblatex',
                  'natbib',
                ]
                  .filter(match)
                  .map((p) => (
                    <label key={p}>
                      <input
                        type="checkbox"
                        disabled={existing.some((i) => i.kind === 'usepackage' && i.value === p)}
                        checked={
                          pkgs.includes(p) || existing.some((i) => i.kind === 'usepackage' && i.value === p)
                        }
                        onChange={() => packages(toggle(pkgs, p))}
                      />
                      {p}
                    </label>
                  ))}
              </>
            )}
          </div>
          <div>
            <h3>Editable LaTeX</h3>
            <textarea className="lt-preview" value={result} onChange={(e) => edit(e.target.value)} />
            {edited !== undefined && (
              <button onClick={() => edit(undefined)}>Resume generated preview</button>
            )}
            {missing.length > 0 && (
              <label>
                <input type="checkbox" checked={withPackages} onChange={() => include(!withPackages)} /> Add
                to preamble · {missing.join(', ')}
              </label>
            )}
            <label>
              Save as reusable snippet
              <input value={name} onChange={(e) => title(e.target.value)} />
            </label>
            <button
              disabled={!name.trim() || !result}
              onClick={() =>
                void save(name, result)
                  .then(() => title(''))
                  .catch((e) => warn(String(e)))
              }
            >
              Save to library
            </button>
            {error && <p className="warning">{error}</p>}
          </div>
        </div>
      </section>
    </div>
  )
}
