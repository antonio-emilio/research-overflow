import { useCallback, useEffect, useRef, useState } from 'react'
import { call, type Document } from '../api'
import { empty, type Store, type Change, type Index } from './model'
type Delta = { changed: Change[]; removed: string[]; issues: string[] }
export function useGraph(
  root: string | undefined,
  generation: number,
  enabled: boolean,
  report: (error: unknown) => void, snapshots:import("../planning/model").Snapshot[],
) {
  const [snapshot, setSnapshot] = useState<{ index: Index; store: Store; revision: string | null }>()
  const [refresh, setRefresh] = useState(0)
  const engine = useRef<{ worker: Worker; known: Map<string, string> } | undefined>(undefined)
  const rebuild = useCallback(() => setRefresh((n) => n + 1), [])
  useEffect(() => {
    setSnapshot(undefined)
    if (!root || !enabled) return
    const worker = new Worker(new URL('./index.worker.ts', import.meta.url), { type: 'module' })
    engine.current = { worker, known: new Map() }
    worker.onerror = (e) => report(e.message)
    return () => {
      worker.terminate()
      engine.current = undefined
    }
  }, [root, enabled, report])
  useEffect(() => {
    const state = engine.current
    if (!state) return
    let stopped = false
    const { worker, known } = state
    call<[Delta, Document | null]>('graph_scan', { known: Object.fromEntries(known) })
      .then(([delta, doc]) => {
        if (stopped) return
        const store: Store = { ...empty, ...(doc ? JSON.parse(doc.text) : {}) }
        if(store.science && (store.science.version!==1 || ![store.science.entities,store.science.reviews,store.science.matrices,store.science.audit,store.science.searches].every(Array.isArray))) throw Error("Unsupported science schema. Restore graph.json or upgrade Research Studio.")
        const maps = [store.views, store.styles, store.redirects, store.aliases, store.colors]
        if (
          maps.some((v) => !v || typeof v !== 'object' || Array.isArray(v)) ||
          !Array.isArray(store.edges) ||
          !Array.isArray(store.rejected) ||
          store.edges.some(
            (e) => !e || ![e.id, e.type, e.source, e.target].every((v) => typeof v === 'string' && v),
          ) ||
          Object.values(store.aliases).some((values) => !Array.isArray(values))
        ) {
          throw Error('Invalid knowledge/graph.json. Check the graph file and reload.')
        }
        for (const file of delta.changed) known.set(file.path, file.stamp)
        for (const path of delta.removed) known.delete(path)
        worker.onmessage = ({ data }) => {
          if (stopped || data.token !== token) return
          if (data.error) report(data.error)
          else setSnapshot({ index: data.index, store, revision: doc?.revision ?? null })
        }
        const token = crypto.randomUUID()
        worker.postMessage({ ...delta, store, token, snapshots })
      })
      .catch((error) => {
        if (!stopped) report(error)
      })
    return () => {
      stopped = true
    }
  }, [root, generation, refresh, enabled, report,snapshots])
  async function save(store: Store) {
    if (!snapshot) return
    await call('graph_save', { revision: snapshot.revision, text: JSON.stringify(store, null, 2) + '\n' })
    rebuild()
  }
  return {
    snapshot,
    save,
    rebuild: () => {
      engine.current?.known.clear()
      engine.current?.worker.postMessage({ reset: true })
      rebuild()
    },
  }
}
