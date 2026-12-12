import { build, extract, type RecordData, type Change, type Store } from './model'
const records = new Map<string, RecordData[]>()
const errors = new Map<string, string>()
self.onmessage = ({
  data,
}: {
  data: {
    token: string
    snapshots:import("../planning/model").Snapshot[]
    reset?: boolean
    changed: Change[]
    removed: string[]
    store: Store
    issues: string[]
  }
}) => {
  if (data.reset) {
    records.clear()
    errors.clear()
    return
  }
  for (const path of data.removed) {
    records.delete(path)
    errors.delete(path)
  }
  for (const file of data.changed) {
    errors.delete(file.path)
    try {
      records.set(file.path, extract(file))
    } catch (error) {
      records.delete(file.path)
      errors.set(file.path, file.path + ' · ' + String(error))
    }
  }
  try {
    const snapshots=data.snapshots.map(s=>({node:{id:s.id,type:'research-snapshot',title:s.title,path:'',tags:s.tags,aliases:[s.tag],description:s.description,meta:{commit:s.commit,created:s.created}},links:s.links.map(target=>({target,type:'preserves',origin:'metadata'}))}))
    const index = build([...records.values()].flat().concat(snapshots), data.store)
    for (const message of [...errors.values(), ...data.issues]) index.issues.push({ message })
    self.postMessage({ index, token: data.token })
  } catch (error) {
    self.postMessage({ token: data.token, error: String(error) })
  }
}
