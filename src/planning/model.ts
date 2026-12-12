export type Dependency = { target: string; type: 'FS' | 'SS' | 'FF' | 'SF'; lag: number; soft: boolean }
export type Item = {
  id: string
  title: string
  type: string
  parent: string
  start: string
  end: string
  actualStart: string
  actualEnd: string
  status: string
  priority: string
  color: string
  progress: number
  mode: string
  weight: number
  links: string[]
  deps: Dependency[]
  description: string
  criteria: string
  reason: string
  tags: string
  category: string
  details: string
}
export type Plan = {
  id: string
  title: string
  items: Item[]
  academic: number
  baseline?: { id: string; title: string; created: string; revision: string; description: string }
}
export type Snapshot = {
  id: string
  title: string
  tag: string
  commit: string
  created: string
  category: string
  description: string
  notes: string
  links: string[]
  tags: string[]
  author: string
  branch: string
  dependencies: string[]
  problem: string
}
export const kinds = ['Objective', 'Work package', 'Activity', 'Milestone', 'Deliverable', 'Deadline', 'Risk']
export const statuses = [
  'Proposed',
  'Planned',
  'Not started',
  'In progress',
  'Blocked',
  'On hold',
  'Completed',
  'Cancelled',
]
export const day = (date: string) => Date.parse(date + 'T00:00:00Z') / 86400000
export const iso = (day: number) => new Date(day * 86400000).toISOString().slice(0, 10)
export const add = (date: string, count: number) => iso(day(date) + count)
export const point = (i: Item) => ['Milestone', 'Deadline'].includes(i.type)
export function item(start: string, type = 'Activity', title = ''): Item {
  return {
    id: crypto.randomUUID(),
    title,
    type,
    start,
    end: add(start, type === 'Activity' ? 13 : 0),
    actualStart: '',
    actualEnd: '',
    status: 'Planned',
    priority: 'Medium',
    weight: 1,
    mode: 'Manual',
    progress: 0,
    color: '#368f85',
    parent: '',
    links: [],
    deps: [],
    description: '',
    criteria: '',
    reason: '',
    tags: '',
    category: '',
    details: '',
  }
}
export const templates: Record<string, string[]> = {
  Blank: [],
  'Three-year PhD': ['Literature review', 'Research design', 'Experiments', 'Thesis writing'],
  'Four-year PhD': ['Literature review', 'Research design', 'Prototype', 'Validation', 'Thesis writing'],
  Publication: ['Outline', 'Experiments', 'Manuscript', 'Internal review', 'Submission'],
  Review: ['Protocol', 'Search', 'Screening', 'Extraction', 'Synthesis'],
  Hardware: ['Architecture', 'Implementation', 'Integration', 'Evaluation'],
  Software: ['Design', 'Implementation', 'Testing', 'Release'],
  Experiment: ['Protocol', 'Data collection', 'Analysis'],
  Thesis: ['Outline', 'Chapters', 'Revision', 'Defense'],
  Conference: ['Abstract', 'Submission', 'Rebuttal', 'Camera ready', 'Presentation'],
  Committee: ['Progress review', 'Evidence', 'Presentation'],
}
export function template(title: string, key: string, start: string): Plan {
  const names = templates[key]
  const items: Item[] = []
  if (names.length) {
    const duration = key.includes('PhD')
      ? Math.floor((key.startsWith('Three') ? 1095 : 1460) / names.length)
      : 14
    const objective = {
      ...item(start, 'Objective', title),
      mode: 'Children',
      end: add(start, duration * names.length - 1),
    }
    items.push(objective)
    names.forEach((name, i) => {
      const row = item(add(start, duration * i), 'Activity', name)
      row.parent = objective.id
      row.end = add(row.start, duration - 1)
      if (i) row.deps.push({ target: items.at(-1)!.id, type: 'FS', lag: 0, soft: false })
      items.push(row)
    })
    items.push({ ...item(objective.end, 'Milestone', 'Final review'), parent: objective.id })
  }
  return { title, id: crypto.randomUUID(), academic: 1, items }
}
export function validate(plan: Plan) {
  const map = new Map(plan.items.map((i) => [i.id, i]))
  if (!plan.title.trim() || map.size !== plan.items.length) throw Error('Invalid title or duplicate item ID.')
  for (const i of plan.items) {
    if (
      !i.title.trim() ||
      !i.id ||
      !i.start ||
      !i.end ||
      ![i.start, i.end, i.actualStart, i.actualEnd]
        .filter(Boolean)
        .every((d) => Number.isFinite(day(d)) && iso(day(d)) === d) ||
      i.start > i.end ||
      (i.actualEnd && i.actualStart > i.actualEnd) ||
      (point(i) && i.start !== i.end)
    )
      throw Error('Check title and dates for ' + i.title)
    if (
      i.progress < 0 ||
      i.progress > 100 ||
      !Number.isFinite(i.progress) ||
      !(i.weight > 0) ||
      !Array.isArray(i.links) ||
      !Array.isArray(i.deps) ||
      i.deps.some((d) => !Number.isInteger(d.lag) || !['FS', 'SS', 'SF', 'FF'].includes(d.type))
    )
      throw Error('Check progress, weights and dependencies.')
  }
  for (const mode of ['parent', 'dependency']) {
    const done = new Set<string>(),
      stack = new Set<string>()
    function visit(id: string) {
      if (done.has(id)) return
      const i = map.get(id)
      if (!i || stack.has(id)) throw Error('Missing or circular ' + mode + ' · ' + (i?.title || id))
      stack.add(id)
      if (mode === 'parent') {
        if (i.parent) visit(i.parent)
      } else for (const d of i.deps) visit(d.target)
      stack.delete(id)
      done.add(id)
    }
    for (const id of map.keys()) visit(id)
  }
}
export function shift(i: Item, n: number, handle = 'move') {
  const start = add(i.start, n),
    end = add(i.end, n)
  if (point(i) || handle === 'move') return { ...i, start, end }
  if (handle === 'start') return { ...i, start: start > i.end ? i.end : start }
  return { ...i, end: end < i.start ? i.start : end }
}
const length = (i: Item) => day(i.end) - day(i.start) + (point(i) ? 0 : 1)
function offset(a: Item, b: Item, d: Dependency) {
  return (d.type[0] === 'F' ? length(a) : 0) - (d.type[1] === 'F' ? length(b) : 0) + d.lag
}
export function schedule(items: Item[]) {
  const map = new Map(items.map((i) => [i.id, i]))
  const conflicts: string[] = [],
    critical = new Set<string>()
  const finish = new Map<string, number>(),
    previous = new Map<string, string>()
  function earliest(i: Item): number {
    if (finish.has(i.id)) return finish.get(i.id)!
    let value = 0
    for (const d of i.deps) {
      if (d.soft) continue
      const a = map.get(d.target)!
      const gap = offset(a, i, d)
      const delta = day(a.start) + gap - day(i.start)
      if (delta > 0) conflicts.push(a.title + ' → ' + i.title + ' · move start to ' + add(i.start, delta))
      const next = earliest(a) + gap
      if (next >= value) {
        value = next
        previous.set(i.id, a.id)
      }
    }
    finish.set(i.id, value)
    return value
  }
  let last = '',
    max = -1
  for (const i of items) {
    const end = earliest(i) + length(i)
    if (end > max && (!items.some((x) => x.parent === i.id) || i.deps.length)) {
      max = end
      last = i.id
    }
  }
  while (last) {
    critical.add(last)
    last = previous.get(last) || ''
  }
  return { critical, conflicts }
}
export function progress(items: Item[], tasks: Map<string, string>) {
  const children = new Map<string, Item[]>()
  for (const i of items) {
    if (!children.has(i.parent)) children.set(i.parent, [])
    children.get(i.parent)!.push(i)
  }
  function calc(i: Item, seen: Set<string>): number | undefined {
    if (i.type === 'Milestone') return i.status === 'Completed' ? 100 : 0
    if (i.mode === 'Manual') return i.progress
    if (i.mode === 'Tasks') {
      const ids = i.links.filter((id) => tasks.has(id) && !seen.has(id))
      ids.forEach((id) => seen.add(id))
      return ids.length ? (100 * ids.filter((id) => tasks.get(id) === 'Done').length) / ids.length : undefined
    }
    let sum = 0,
      total = 0
    for (const child of children.get(i.id) || []) {
      if (i.mode === 'Milestones' && child.type !== 'Milestone') continue
      const value = calc(child, seen)
      if (value === undefined) continue
      const w = i.mode === 'Children' ? 1 : child.weight
      sum += value * w
      total += w
    }
    return total ? sum / total : undefined
  }
  return new Map(items.map((i) => [i.id, Math.round(calc(i, new Set()) || 0)]))
}
export function changes(plan: Plan, base: Plan) {
  const before = new Map(base.items.map((i) => [i.id, i]))
  const rows = plan.items.map((i) => {
    const a = before.get(i.id)
    before.delete(i.id)
    if (!a) return '+ ' + i.title
    return (
      i.title +
      ' · start ' +
      (day(i.start) - day(a.start)) +
      'd · finish ' +
      (day(i.end) - day(a.end)) +
      'd · duration ' +
      (length(i) - length(a)) +
      'd' +
      (i.actualEnd ? ' · actual finish ' + (day(i.actualEnd) - day(a.end)) + 'd' : '') +
      ' · ' +
      a.status +
      ' → ' +
      i.status +
      (i.reason ? ' · ' + i.reason : '')
    )
  })
  return [...rows, ...[...before.values()].map((i) => 'Removed · ' + i.title)]
}
