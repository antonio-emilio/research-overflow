export type Metadata = {
  id: string
  title: string
  main: string
  kind: string
  engine: string
  status: string
  description?: string
  tags?: string[]
  references: string[]
  citations: string[]
  managed?: string
  created: number
  comments: {
    file: string
    line: number
    text: string
    done: boolean
    task?: string
    anchor?: string
    suggestion?: string
  }[]
  snippets?: Record<string, string>
}
export type Details = {
  files: string[]
  texts: Record<string, string>
  metadata: { text: string; revision: string }
}
export type Build = {
  ok: boolean
  duration: number
  log: string
  manifest: {
    token: string
    main: string
    engine: string
    version: string
    created: number
    source: Record<string, string>
  }
}
export const templates: Record<string, string> = {
  'IEEE conference': '[conference]{IEEEtran}',
  'IEEE journal': '[journal]{IEEEtran}',
  Article: '{article}',
  Thesis: '[12pt]{book}',
  Report: '{report}',
  Proposal: '[11pt]{article}',
  Presentation: '{beamer}',
  Letter: '{letter}',
  Blank: '',
}
export const esc = (s: string) =>
  s.replace(
    /[\\{}%$&#_^~]/g,
    (x) =>
      ({ '\\': '\\textbackslash{}', '^': '\\textasciicircum{}', '~': '\\textasciitilde{}' })[x] || '\\' + x,
  )
export function template(kind: string, title: string, author: string) {
  if (!templates[kind]) return ''
  const intro =
    kind === 'Presentation'
      ? '\\frame{\\titlepage}\n\\begin{frame}{Introduction}\n\n\\end{frame}'
      : '\\maketitle\n\n\\section{Introduction}\n\n\n\\section{Methodology}\n\n\n\\section{Results}\n\n\n\\section{Conclusion}\n'
  if (kind === 'Letter')
    return (
      '\\documentclass{letter}\n\\signature{' +
      esc(author) +
      '}\n\\begin{document}\n\\begin{letter}{Recipient}\n\\opening{Dear Editor,}\n\n\\closing{Sincerely,}\n\\end{letter}\n\\end{document}\n'
    )
  return `\\documentclass${templates[kind]}
\\usepackage{amsmath,amssymb,graphicx,booktabs}
\\title{${esc(title)}}
\\author{${esc(author)}}
\\date{}
\\begin{document}
${intro}
\\end{document}
`
}
export function parseData(text: string) {
  const line = text.split(/\r?\n/)[0]
  const sep = line.includes('\t') ? '\t' : line.includes(';') ? ';' : ','
  const rows: string[][] = []
  let row: string[] = [],
    value = '',
    quoted = false
  const input = text.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '')
  for (let i = 0; i < input.length; i++) {
    const c = input[i]
    if (c === '"' && (quoted || !value)) {
      if (quoted && input[i + 1] === '"') {
        value += '"'
        i++
      } else quoted = !quoted
    } else if (!quoted && (c === sep || c === '\n')) {
      row.push(value)
      value = ''
      if (c === '\n') {
        rows.push(row)
        row = []
      }
    } else value += c
  }
  if (quoted) throw Error('Check quoted CSV fields')
  if (value || row.length) rows.push([...row, value])
  if (
    !rows.length ||
    rows.some((r) => r.length !== rows[0].length) ||
    rows.length > 1000 ||
    rows[0].length > 60
  )
    throw Error('Use rectangular data up to 1,000 rows and 60 columns')
  return rows
}
export const grid = (data: string[][], raw = false) =>
  data.map((row) => row.map((v) => (raw ? v : esc(v))).join(' & ')).join(' \\\\\n')
export function table(
  data: string[][],
  caption: string,
  label: string,
  align: string,
  raw = false,
  wide = false,
) {
  const type = wide ? 'table*' : 'table'
  return `\\begin{${type}}[htbp]
\\centering
\\caption{${esc(caption)}}
\\label{${label}}
\\begin{tabular}{${align}}
\\toprule
${grid(data.slice(0, 1), raw)} \\\\
\\midrule
${grid(data.slice(1), raw)} \\\\
\\bottomrule
\\end{tabular}
\\end{${type}}`
}
export function plot(rows: string[][], x: number, y: number, style: string) {
  const pts = rows.slice(1).map((row) => [row[x], row[y]])
  if (
    !pts.length ||
    pts.some((pair) =>
      pair.some(
        (n) => !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:[Ee][+-]?\d+)?$/.test(n?.trim()) || !Number.isFinite(Number(n)),
      ),
    )
  )
    return ''
  return `\\begin{tikzpicture}
\\begin{axis}[width=0.94\\linewidth,xlabel={${esc(rows[0][x])}},ylabel={${esc(rows[0][y])}},grid=major]
\\addplot[${style}] coordinates {${pts.map((pair) => '(' + pair.map((n) => n.trim()).join(',') + ')').join(' ')}};
\\end{axis}
\\end{tikzpicture}`
}
export function scan(texts: Record<string, string>) {
  return Object.entries(texts).flatMap(([file, text]) =>
    text
      .split('\n')
      .flatMap((s, i) =>
        [
          ...s
            .replace(/(?<!\\)%.*/, '')
            .matchAll(
              /\\(chapter|section|subsection|subsubsection|label|input|include|(?:auto|eq|page)?ref|cite\w*|usepackage|documentclass|bibliography|includegraphics)\*?(?:\[[^\]]*\])*\{([^}]+)\}/g,
            ),
        ].flatMap((m) =>
          (['usepackage', 'bibliography'].includes(m[1]) || m[1].startsWith('cite')
            ? m[2].split(',')
            : [m[2]]
          ).map((v) => ({ file, line: i + 1, kind: m[1], value: v.trim() })),
        ),
      ),
  )
}
export const bibKeys = (s: string) => Array.from(s.matchAll(/^\s*@\w+\s*[{(]\s*([^,\s]+)\s*,/gm), (m) => m[1])
export function problems(texts: Record<string, string>) {
  const items = scan(texts),
    issues: string[] = []
  const keys = Object.entries(texts)
    .filter(([f]) => f.endsWith('.bib'))
    .flatMap(([, s]) => bibKeys(s))
  const labels = items.filter((i) => i.kind === 'label').map((i) => i.value)
  for (const list of [labels, keys])
    for (const name of new Set(list.filter((v, i) => list.indexOf(v) !== i)))
      issues.push('Duplicate key ' + name)
  for (const i of items) {
    if (i.kind.endsWith('ref') && !labels.includes(i.value)) issues.push('Undefined reference ' + i.value)
    if (i.kind.startsWith('cite') && !keys.includes(i.value)) issues.push('Unknown citation ' + i.value)
  }
  return issues
}
export const diagnostics = (log: string) =>
  log.split('\n').filter((l) => /warning|error|^!|^.+:\d+:|overfull|underfull|not found|bwrap:/i.test(l))
export const snippets: Record<string, string> = {
  'Numbered list': '\\begin{enumerate}\n\\item First item\n\\end{enumerate}',
  'Bullet list': '\\begin{itemize}\n\\item First item\n\\end{itemize}',
  Abstract: '\\begin{abstract}\n\n\\end{abstract}',
  'Code block': '\\begin{verbatim}\n\n\\end{verbatim}',
  'Aligned equations': '\\begin{align}\na &= b \\\\\nc &= d\n\\end{align}',
  Theorem: '\\newtheorem{theorem}{Theorem}\n\\begin{theorem}\n\n\\end{theorem}',
  Footnote: '\\footnote{}',
  'Input file': '\\input{sections/intro}',
  'Page break': '\\newpage',
  'Reviewer response':
    '\\paragraph{Reviewer comment}\n\\begin{quote}\n\n\\end{quote}\n\\paragraph{Response}\n',
  'Flow diagram':
    '\\begin{tikzpicture}\n\\node[draw] (a) at (0,0) {Input};\n\\node[draw] (b) at (3,0) {Output};\n\\draw[->] (a) -- (b);\n\\end{tikzpicture}',
  Circuit:
    '\\begin{circuitikz}\n\\draw (0,0) to[V,l=$V$] (0,2) to[R,l=$R$] (3,2) to[C,l=$C$] (3,0) -- (0,0);\n\\end{circuitikz}',
}

// Round-trip only the exact booktabs subset produced by this builder.
export function parseTable(input: string) {
  const match = input
    .trim()
    .match(
      /^\\begin\{(table\*?)\}\[htbp\]\s*\\centering\s*\\caption\{([^{}]*)\}\s*\\label\{([^{}]*)\}\s*\\begin\{tabular\}\{([lcr|]+)\}\s*\\toprule\n([\s\S]+?)\n\\bottomrule\s*\\end\{tabular\}\s*\\end\{\1\}$/,
    )
  if (!match) return
  const parts = match[5].split('\n\\midrule\n')
  if (parts.length !== 2 || !parts.every((p) => p.endsWith(' \\\\'))) return
  const cells = parts.flatMap((p) =>
    p
      .slice(0, -3)
      .split(' \\\\\n')
      .map((r) => r.split(' & ')),
  )
  if (
    cells.some(
      (r) =>
        r.length !== cells[0].length ||
        r.some((v) => /\\(begin|end|multicolumn|multirow)|(?<!\\)%|\n/.test(v)),
    )
  )
    return
  const caption = match[2].replace(/\\([%$&#_])/g, '$1')
  if (table(cells, caption, match[3], match[4], true, match[1] === 'table*') !== input.trim()) return
  return { data: cells, caption, label: match[3], align: match[4], wide: match[1] === 'table*' }
}
export function nextLabel(prefix: string, texts: Record<string, string>) {
  const names = new Set(
    scan(texts)
      .filter((i) => i.kind === 'label')
      .map((i) => i.value),
  )
  let n = 1
  while (names.has(prefix + ':' + n)) n++
  return prefix + ':' + n
}
