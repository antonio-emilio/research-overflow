import { parse } from 'yaml'

export const relations =
  'based_on investigates tests challenges limits reported_in contributes_to belongs_to blocks achieves delivers documents preserves completed_at evidence_for related_to cites references contains part_of describes explains extends inspired_by supports contradicts compares_with implements uses evaluates validates produces depends_on addresses derived_from reproduces improves supersedes documented_in motivates limited_by'.split(
    ' ',
  )
export const kinds =
  'evidence assumption methodology table conclusion limitation manuscript-section concept topic question gap hypothesis claim result figure dataset milestone decision chapter reference book interpretation'.split(
    ' ',
  )
export type Entity = {
  id: string
  title: string
  type: string
  path: string
  meta: Record<string, string>
  aliases: string[]
  tags: string[]
  description: string
  parent?: string
}
export type Edge = {
  id: string
  source: string
  target: string
  type: string
  origin: string
  description?: string
  label?: string
  evidence?: string
  confidence?: string
  created?: string
  modified?: string
  undirected?: boolean
}
export type Style = {
  label: string
  description: string
  inverse: string
  color: string
  line: string
  undirected: boolean
}
export type Store = {
  science?: import('../science/model').Science
  edges: Edge[]
  styles: Record<string, Style>
  views: Record<string, Options>
  redirects: Record<string, string>
  colors: Record<string, string>
  rejected: string[]
  aliases: Record<string, string[]>
}
export const empty: Store = {
  edges: [],
  styles: {},
  views: {},
  redirects: {},
  colors: {},
  rejected: [],
  aliases: {},
}
export const defaults = {
  center: '',
  depth: 1,
  layout: 'Force',
  hidden: [] as string[],
  types: ['source', 'commit', 'annotation', 'quotation', 'external'],
  edges: [] as string[],
  origin: '',
  isolation: 'All',
  labels: false,
  size: 'Fixed',
  width: 1.6,
  repulsion: 450,
  distance: 110,
  strength: 0.4,
  gravity: 0.045,
  collision: 30,
  filters: {} as Record<string, string>,
  evidence: false,
  expanded: [] as string[],
  collapsed: [] as string[],
  suggest: false,
}
export type Options = typeof defaults
export type Change = { path: string; stamp: string; modified: number; text?: string; error?: string }
export type Issue = { message: string; source?: string; edge?: Edge }
type Link = { target: string; type: string; origin: string; description?: string; evidence?: string }
export type RecordData = { node: Entity; links: Link[] }
export type Index = { nodes: Map<string, Entity>; edges: Edge[]; adj: Map<string, Edge[]>; issues: Issue[] }
const folders: Record<string, string> = {
  journal: 'journal',
  tasks: 'task',
  experiments: 'experiment',
  knowledge: 'note',
  publications: 'publication',
  projects: 'project',
  diagrams: 'diagram',
  results: 'result',
  figures: 'figure',
  datasets: 'dataset',
}
const strings = (value: unknown): string[] =>
  [value]
    .flat()
    .filter((v) => typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean')
    .map((v) => String(v).trim())
    .filter(Boolean)
const norm = (s: string) =>
  s
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\/(dx\.)?doi\.org\//, '')
export function extract({ path, text, modified, error }: Change): RecordData[] {
  if (error) throw Error(error)
  if(path.startsWith('roadmaps/')&&path.endsWith('/plan.json')&&text){
    const plan=JSON.parse(text) as import('../planning/model').Plan
    return plan.items.map(i=>({
      node:{id:i.id,title:i.title,type:i.type.toLowerCase().replaceAll(' ','-'),path,description:i.description,tags:i.tags.split(',').map(t=>t.trim()).filter(Boolean),aliases:[],meta:{status:i.status,start:i.start,end:i.end,plan:plan.title}},
      links:[...i.links.map(target=>({target,type:'references',origin:'metadata'})),...i.deps.map(d=>({target:d.target,type:'depends_on',origin:'metadata'})),...(i.parent?[{target:i.parent,type:'belongs_to',origin:'metadata'}]:[])]
    }))
  }
  const manuscript = path.match(/^publications\/([^/]+)\/manuscript\/(.+\.tex)$/)
  if (manuscript && text !== undefined) {
    const owner = manuscript[1]
    const source = text.replace(/(?<!\\)%[^\n]*/g, '')
    const citations = new Set([...source.matchAll(/\\(?:cite\w*|parencite|textcite|autocite)(?:\[[^\]]*\])*\{([^}]+)\}/g)]
      .flatMap(m=>m[1].split(',').map(k=>k.trim())).filter(Boolean))
    const records: RecordData[] = [{
      node:{id:path,title:manuscript[2],type:'manuscript-source',path,meta:{manuscript:owner},aliases:[],tags:[],description:source.slice(0,400)},
      links:[{target:owner,type:'part_of',origin:'metadata'}, ...[...citations].map(target=>({target,type:'cites',origin:'metadata'}))]
    }]
    const types:Record<string,string>={fig:'figure',tab:'table',eq:'equation',alg:'algorithm',chap:'chapter',sec:'section'}
    for(const match of source.matchAll(/\\label\{([^}]+)\}/g)){
      const label=match[1],type=types[label.split(':')[0]]||'reference'
      records.push({node:{id:owner+'#'+label,title:label,type,path,meta:{manuscript:owner},aliases:[],tags:[],description:manuscript[2]},
        links:[{target:path,type:'part_of',origin:'metadata'}]})
    }
    return records
  }
  const name = path.split('/').at(-1)!
  const project = path.match(/^projects\/([^/]+)\/files\/(.+)/)
  const base = { path, modified: new Date(modified * 1000).toISOString().slice(0, 10) }
  if (path.endsWith('/annotations.json') && text) {
    return JSON.parse(text).map((a: Record<string, string>) => ({
      node: {
        id: a.id,
        title: (a.text || a.comment || a.kind).slice(0, 90),
        description: [a.text, a.comment].filter(Boolean).join(' · '),
        type: a.kind === 'quotation' ? 'quotation' : 'annotation',
        path,
        tags: [],
        aliases: [],
        parent: a.paperId,
        meta: { ...base, page: String(a.page), created: a.date, quote:a.text||'',checksum:a.checksum||'' },
      },
      links: [{ target: a.paperId, type: 'part_of', origin: 'metadata' }],
    }))
  }
  let data: Record<string, unknown> = {}
  let body = text ?? ''
  const header = body.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/)
  if (header) {
    data = parse(header[1]) ?? {}
    body = body.slice(header[0].length)
  } else if (text && /\.(yaml|json)$/.test(path)) {
    data = parse(text)
    body = ''
  }
  const meta: Record<string, string> = { ...base }
  for (const [key, value] of Object.entries(data)) {
    const parts = strings(value)
    if (parts.length) meta[key] = parts.join(', ')
  }
  const paper = name === 'paper.yaml'
  const type =
    project || path.startsWith('code/')
      ? 'source'
      : paper
        ? String((data.bibliographic as { publication_type?: string })?.publication_type) === 'book'
          ? 'book'
          : 'paper'
        : name === 'project.yaml'
          ? 'project'
          : meta.type ||
            meta.kind ||
            (path.startsWith('journal/meetings/')
              ? 'meeting'
              : /\.(png|jpe?g|svg|webp)$/i.test(name)
                ? 'figure'
                : /\.(csv|parquet|tsv)$/i.test(name)
                  ? 'dataset'
                  : folders[path.split('/')[0]] || 'note')
  const id = meta.id || path
  const title = meta.title || body.match(/^# (.+)$/m)?.[1] || name.replace(/\.md$/, '')
  const aliases = strings(data.aliases)
  if (paper) aliases.push(path.replace(/paper\.yaml$/, 'original.pdf'))
  const node: Entity = {
    id,
    title,
    type,
    path,
    meta,
    tags: strings(data.tags),
    aliases,
    description:
      meta.description ||
      meta.definition ||
      meta.notes ||
      body
        .replace(/^# .*$/m, '')
        .trim()
        .slice(0, 400),
  }
  const links: Link[] = []
  const add = (target: string, type = 'references', origin = 'metadata') =>
    links.push({ target, type, origin })
  if (project) {
    meta.project = project[1]
    add('projects/' + project[1] + '/project.yaml', 'part_of')
  }
  if (name === 'project.yaml' && !project) meta.folder = path.split('/')[1]
  for (const key of new Set([
    'project',
    'projects',
    'meeting',
    'paper',
    'papers',
    'result',
    'results',
    'experiment',
    'hypothesis_id',
    'references',
    'citations',
    'figure',
    'figures',
    'task',
    'tasks',
    'dataset',
    'publication',
    'source',
    'concepts',
    ...relations,
  ])) {
    if (key === 'source' && paper) continue
    for (const value of strings(data[key])) {
      add(
        value,
        key === 'citations' ? 'cites' : relations.includes(key) ? key : 'references',
        paper ? 'bibliography' : 'metadata',
      )
    }
  }
  for (const rel of Array.isArray(data.relationships) ? data.relationships : []) {
    if (typeof rel?.target === 'string')
      links.push({ ...rel, type: rel.type || 'related_to', origin: 'metadata' })
  }
  const clean = (body + '\n' + (meta.notes || '')).replace(/^```[^]*?^```.*$/gm, '').replace(/`[^`\n]*`/g, '')
  for (const match of clean.matchAll(/\[\[([^\]\n|]+)(?:\|[^\]\n]*)?\]\]/g))
    add(match[1], 'references', 'markdown')
  for (const match of clean.matchAll(/\[[^\]\n]*\]\(([^)\n]+)\)/g)) {
    const href = match[1].split('#')[0]
    if (!href || /^[a-z]+:/i.test(href)) continue
    const parts = href.startsWith('/') ? [] : path.split('/').slice(0, -1)
    for (const segment of href.split('/')) {
      if (segment === '..') parts.pop()
      else if (segment && segment !== '.') {
        try {
          parts.push(decodeURIComponent(segment))
        } catch {
          parts.push(segment)
        }
      }
    }
    add(parts.join('/'), 'references', 'markdown')
  }
  for (const match of clean.matchAll(/\[([^\]\n]*@[\w:.-]+[^\]\n]*)\]/g))
    for (const key of match[1].matchAll(/(?:^|[;\s-])@([\w:.-]+)/g)) add(key[1], 'cites', 'markdown')
  const output = [{ node, links }]
  const hash = meta.commit || meta.git_commit || meta.revision
  if (hash && /^[a-f\d]{7,40}$/i.test(hash)) {
    const commit = 'git:' + (meta.project || 'workspace') + ':' + hash
    add(commit, 'uses')
    if (meta.code_file) add(meta.code_file, 'uses')
    output.push({
      node: {
        id: commit,
        type: 'commit',
        title: hash.slice(0, 12),
        path: '',
        description: hash,
        meta: {
          commit: hash,
          project: meta.project || '',
          file: meta.code_file || '',
          lines: meta.lines || '',
        },
        aliases: [],
        tags: [],
      },
      links: [],
    })
  }
  return output
}

export function build(records: RecordData[], store: Store): Index {
  if(store.science){
    const {entities,matrices,reviews}=store.science
    records=records.concat(entities.map(node=>({node,links:[]})))
    function project(id:string,title:string,type:string,ids:string[]){
      records.push({node:{id,title,type,path:'',meta:{},tags:[],aliases:[],description:''},
        links:[...new Set(ids)].map(target=>({target,type:'based_on',origin:'metadata'}))})
    }
    for(const m of matrices)project(m.id,m.title,'matrix',[...m.rows,...Object.values(m.cells).flatMap(c=>c.sources)])
    for(const r of reviews)project(r.id,r.title,'review',[r.matrix,...r.batches.flatMap(b=>b.ids),...r.history.flatMap(h=>h.source?[h.source]:[])])
  }
  const manifests = new Map(records.filter((r) => r.node.meta.folder).map((r) => [r.node.id, r]))
  const combined: RecordData[] = []
  for (const r of records) {
    const manifest = manifests.get(r.node.id)
    if (manifest && r.node.path === 'projects/' + manifest.node.meta.folder + '/README.md') continue
    combined.push(r)
  }
  const notes = new Map(
    records.filter((r) => r.node.path.endsWith('/README.md')).map((r) => [r.node.path, r]),
  )
  records = combined.map((r) => {
    if (!r.node.meta.folder) return r
    const note = notes.get('projects/' + r.node.meta.folder + '/README.md')
    if (!note || note.node.id !== r.node.id) return r
    return {
      node: {
        ...note.node,
        meta: { ...note.node.meta, ...r.node.meta },
        aliases: [...note.node.aliases, r.node.path],
      },
      links: [...note.links, ...r.links],
    }
  })
  const nodes = new Map<string, Entity>(),
    lookup = new Map<string, Set<string>>(),
    adj = new Map<string, Edge[]>()
  const issues: Issue[] = [],
    edges: Edge[] = []
  const duplicates = new Set<string>()
  const resolve = (id: string) => (Object.hasOwn(store.redirects, id) ? store.redirects[id] : id)
  for (const { node } of records) {
    if (nodes.has(node.id) && node.type !== 'commit') {
      duplicates.add(node.id)
      issues.push({ message: 'Duplicate ID · ' + node.id + ' · ' + node.path, source: node.id })
      continue
    }
    if (resolve(node.id) !== node.id) continue
    const aliases = Object.hasOwn(store.aliases, node.id) ? store.aliases[node.id] : []
    nodes.set(node.id, aliases.length ? { ...node, aliases: [...node.aliases, ...aliases] } : node)
    adj.set(node.id, [])
    const file = node.path.split('/').at(-1)!
    for (const key of [
      node.title,
      node.path,
      file,
      file.replace(/\.md$/, ''),
      node.meta.citation_key,
      node.meta.doi,
      node.meta.folder,
      ...node.aliases,
      ...(Object.hasOwn(store.aliases, node.id) ? store.aliases[node.id] : []),
    ]) {
      if (!key) continue
      const k = norm(key)
      if (!lookup.has(k)) lookup.set(k, new Set())
      lookup.get(k)!.add(node.id)
    }
  }
  for (const [from, to] of Object.entries(store.redirects))
    if (!nodes.has(to)) issues.push({ message: 'Missing merge destination · ' + from + ' → ' + to })
  const seen = new Set<string>()
  function connect(edge: Edge) {
    const { source, target, type } = edge
    if (!nodes.has(source) || !nodes.has(target) || duplicates.has(source) || duplicates.has(target)) {
      issues.push({ message: 'Missing or ambiguous endpoint · ' + source + ' → ' + target, source, edge })
      return
    }
    if (!relations.includes(type) && !Object.hasOwn(store.styles, type))
      issues.push({ message: 'Unknown type · ' + type, source, edge })
    const key = JSON.stringify([source, target, type, edge.origin, edge.description, edge.evidence])
    if (seen.has(key)) {
      if (edge.origin === 'manual') issues.push({ message: 'Duplicate relationship · ' + type, source, edge })
      return
    }
    seen.add(key)
    edges.push(edge)
    adj.get(source)!.push(edge)
    if (source !== target) adj.get(target)!.push(edge)
  }
  for (const { node, links } of records) {
    for (const link of links) {
      const raw = resolve(link.target)
      const matches = lookup.get(norm(raw))
      let target = nodes.has(raw) ? raw : matches?.size === 1 ? [...matches][0] : ''
      if (!target) {
        issues.push({
          message: (matches ? 'Ambiguous' : 'Unresolved') + ' · ' + link.target,
          source: node.id,
        })
        if (link.type !== 'cites' || matches) continue
        target = 'external:' + raw
        nodes.set(target, {
          id: target,
          title: raw,
          type: 'external',
          description: 'Reference outside the library',
          path: '',
          meta: {},
          tags: [],
          aliases: [],
        })
        if (!adj.has(target)) adj.set(target, [])
      }
      const source = resolve(node.id)
      connect({
        ...link,
        source,
        target,
        id:
          'derived:' +
          JSON.stringify([source, target, link.type, link.origin, link.description, link.evidence]),
      })
    }
  }
  for (const edge of store.edges)
    connect({ ...edge, source: resolve(edge.source), target: resolve(edge.target) })
  return { nodes, edges, issues, adj }
}

export const other = (edge: Edge, id: string) => (edge.source === id ? edge.target : edge.source)
export function paths(index: Index, from: string, to: string, limit: number, maxPaths = 5) {
  const results: Edge[][] = []
  const queue = [{ id: from, visited: [from], edges: [] as Edge[] }]
  for (let i = 0; i < queue.length && results.length < maxPaths; i++) {
    const step = queue[i]
    if (step.edges.length >= limit) continue
    for (const edge of index.adj.get(step.id) ?? []) {
      const id = other(edge, step.id)
      if (step.visited.includes(id)) continue
      const edges = [...step.edges, edge]
      if (id === to) {
        results.push(edges)
        if (results.length === maxPaths) break
      } else if (queue.length < 20000) queue.push({ id, visited: [...step.visited, id], edges })
    }
  }
  return results
}
