import { useRef, useState } from 'react'
import type { Core } from 'cytoscape'
import { Canvas } from '../graph/Canvas'
import { defaults, empty } from '../graph/model'
import type { Item } from './model'
export function DependencyGraph({
  rows,
  selected,
  pick,
}: {
  rows: Item[]
  selected: string
  pick: (i: Item) => void
}) {
  const api = useRef<Core | undefined>(undefined)
  const [info, set] = useState('')
  const nodes = rows.map((i) => ({
    id: i.id,
    title: (i.status === 'Blocked' ? 'Blocked · ' : '') + i.title,
    type: i.type,
    path: '',
    description: i.description,
    aliases: [],
    tags: [],
    meta: { color: i.status === 'Blocked' ? '#cd574a' : i.color },
  }))
  const edges = rows.flatMap((i) =>
    i.deps.map((d) => ({
      id: d.target + '-' + i.id,
      source: d.target,
      target: i.id,
      type: d.type,
      origin: 'metadata',
      label: d.type + ' ' + d.lag + 'd' + (d.soft ? ' · informational' : ''),
    })),
  )
  const select = (id: string) => pick(rows.find((i) => i.id === id)!)
  return (
    <>
      <Canvas
        api={api}
        nodes={nodes}
        edges={edges}
        options={{ ...defaults, layout: 'Hierarchy', labels: true }}
        store={empty}
        selected={selected}
        path={[]}
        select={select}
        open={select}
        edge={(e) => set(e.label || '')}
        epoch={0}
        paused={false}
      />
      <small>{info}</small>
    </>
  )
}
