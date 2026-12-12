import { other, type Entity, type Edge, type Index, type Options } from './model'
export const palette: Record<string, string> = {
  paper: '#36aa7a',
  concept: '#418de4',
  note: '#d4ad39',
  source: '#a478d8',
  project: '#905dd8',
  experiment: '#ea8c42',
  task: '#dc78aa',
  publication: '#22aba8',
  gap: '#d94b5a',
  journal: '#36b6cf',
  commit: '#899197',
  claim: '#de775b',
  meeting: '#50abc7',
  result: '#98b43b',
}
export const matches = (n: Entity, q: string) =>
  [n.title, n.type, n.id, n.path, n.meta.citation_key, n.meta.project, ...n.aliases, ...n.tags]
    .join(' ')
    .toLowerCase()
    .includes(q.toLowerCase())
export function view(index: Index, o: Options) {
  const allowed = new Set<string>()
  const adjacency = new Map<string, string[]>()
  for (const n of index.nodes.values()) {
    if (
      n.id !== o.center &&
      (o.types.includes(n.type) ||
        o.hidden.includes(n.id) ||
        Object.entries(o.filters).some(
          ([k, v]) =>
            v && !(k === 'tag' ? n.tags.join(', ') : n.meta[k] || '').toLowerCase().includes(v.toLowerCase()),
        ))
    )
      continue
    allowed.add(n.id)
    adjacency.set(n.id, [])
  }
  const edges = index.edges.filter((e) => {
    if (
      !allowed.has(e.source) ||
      !allowed.has(e.target) ||
      o.edges.includes(e.type) ||
      (o.origin && e.origin !== o.origin)
    )
      return false
    if (
      o.evidence &&
      !['supports', 'contradicts', 'limited_by', 'validates', 'addresses', 'produces'].includes(e.type)
    )
      return false
    adjacency.get(e.source)!.push(e.target)
    adjacency.get(e.target)!.push(e.source)
    return true
  })
  let ids = allowed
  if (o.center) {
    ids = new Set([o.center])
    let layer = [o.center]
    for (let d = 0; d < o.depth; d++) {
      const next: string[] = []
      for (const id of layer)
        if (!o.collapsed.includes(id))
          for (const neighbor of adjacency.get(id) ?? [])
            if (!ids.has(neighbor)) {
              ids.add(neighbor)
              next.push(neighbor)
            }
      layer = next
    }
    for (const id of o.expanded)
      if (ids.has(id)) for (const neighbor of adjacency.get(id) ?? []) ids.add(neighbor)
  }
  for (const id of ids) {
    const connected = adjacency.get(id)?.length
    if (
      id !== o.center &&
      ((!connected && (o.isolation === 'Connected' || o.evidence)) ||
        (connected && o.isolation === 'Isolated'))
    )
      ids.delete(id)
  }
  return {
    nodes: [...index.nodes.values()].filter((n) => ids.has(n.id)),
    edges: edges.filter((e) => ids.has(e.source) && ids.has(e.target)),
  }
}
export function analytics(index: Index) {
  const nodes = [...index.nodes.values()]
  const seen = new Set<string>()
  let components = 0
  for (const n of nodes) {
    if (seen.has(n.id)) continue
    components++
    const pending = [n.id]
    while (pending.length) {
      const id = pending.pop()!
      if (seen.has(id)) continue
      seen.add(id)
      for (const e of index.adj.get(id) ?? []) pending.push(other(e, id))
    }
  }
  const rules: Record<string, string[]> = {
    paper: ['note'],
    experiment: ['commit'],
    gap: ['task'],
    publication: ['result', 'experiment'],
    concept: ['paper', 'reference', 'book'],
  }
  const missing = nodes.filter(
    (n) =>
      Object.hasOwn(rules, n.type) &&
      !index.adj.get(n.id)?.some((e) => rules[n.type].includes(index.nodes.get(other(e, n.id))!.type)),
  )
  const degree = (n: Entity) => index.adj.get(n.id)?.length ?? 0
  return {
    components,
    isolated: nodes.filter((n) => !degree(n)).length,
    top: nodes.sort((a, b) => degree(b) - degree(a)).slice(0, 8),
    missing,
    rules,
  }
}
export function suggest(n: Entity, index: Index, rejected: string[]) {
  const linked = new Set(index.adj.get(n.id)?.map((e) => other(e, n.id)))
  const edges: Edge[] = []
  for (const target of index.nodes.values()) {
    if (target.id === n.id || linked.has(target.id)) continue
    const tags = n.tags.filter((t) => target.tags.includes(t))
    const id = JSON.stringify([n.id, target.id].sort())
    if (tags.length && !rejected.includes(id))
      edges.push({
        source: n.id,
        target: target.id,
        type: 'related_to',
        origin: 'suggestion',
        description: 'Shared tags · ' + tags.join(', '),
        id,
      })
    if (edges.length === 12) break
  }
  return edges
}
