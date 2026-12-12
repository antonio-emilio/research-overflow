import { useEffect, useState } from 'react'
import { ArrowUp, FileText, Folder, FolderOpen, RefreshCw } from 'lucide-react'
import { call } from './api'

export type Mode = 'files' | 'git' | 'linked'
export type Project = { id: string; title: string; mode: Mode; remote: string | null; folder: string }
type Child = { name: string; directory: boolean }
export const modeLabel: Record<Mode, string> = { files: 'Workspace files', git: 'Git checkout', linked: 'Linked folder' }

export function ProjectBrowser({ folder, project, generation, openSource, openNote, report }: {
  folder: string; project?: Project; generation: number
  openSource: (folder: string, path: string) => void
  openNote: (path: string) => void
  report: (error: unknown) => void
}) {
  const [relative, setRelative] = useState('')
  const [rows, setRows] = useState<Child[]>()
  const [error, setError] = useState('')
  const [refresh, setRefresh] = useState(0)
  const [reconnecting, setReconnecting] = useState(false)
  const segments = relative ? relative.split('/') : []
  const refreshFolder = () => setRefresh(value => value + 1)

  useEffect(() => {
    window.addEventListener('focus', refreshFolder)
    return () => window.removeEventListener('focus', refreshFolder)
  }, [])

  useEffect(() => {
    let cancelled = false
    call<Child[]>('list_project_folder', { folder, relative }).then(result => {
      if (!cancelled) { setRows(result); setError('') }
    }).catch(error => {
      if (!cancelled) { setRows(undefined); setError(String(error)) }
    })
    return () => { cancelled = true }
  }, [folder, relative, generation, refresh])

  function navigate(path: string) {
    setRows(undefined)
    setError('')
    setRelative(path)
  }

  async function reconnect() {
    setReconnecting(true)
    try {
      if (await call<boolean>('reconnect_project', { folder })) {
        navigate('')
        refreshFolder()
      }
    } catch (error) { report(error) }
    finally { setReconnecting(false) }
  }

  const title = project?.title ?? (folder === '@projects' ? 'Existing project records' : 'Workspace code')
  return <section className="project-browser" aria-label="Project file explorer">
    <header className="project-header">
      <div><h2>{title}</h2>{project && <small>{modeLabel[project.mode]}{project.mode !== 'linked' && ` · projects/${project.folder}/files`}</small>}</div>
      <div className="project-actions">
        {project && <button onClick={() => openNote(`projects/${project.folder}/README.md`)}><FileText /> Project notes</button>}
        {(project?.mode === 'linked' || (project?.mode === 'git' && error && !relative)) && <button disabled={reconnecting} onClick={() => void reconnect()}>
          {reconnecting ? 'Connecting…' : project.mode === 'linked' ? 'Change linked folder' : 'Restore Git checkout'}
        </button>}
        <button title="Refresh files" aria-label="Refresh files" onClick={refreshFolder}><RefreshCw /></button>
        <button onClick={() => void call('show_project_folder', { folder, relative }).catch(report)}><FolderOpen /> Open in file manager</button>
      </div>
    </header>
    <nav className="project-breadcrumb" aria-label="Project folder">
      <button disabled={!relative} title="Parent folder" aria-label="Parent folder" onClick={() => navigate(segments.slice(0, -1).join('/'))}><ArrowUp /></button>
      <button disabled={!relative} onClick={() => navigate('')}>Files</button>
      {segments.map((segment, index) => <button key={index} disabled={index === segments.length - 1} onClick={() => navigate(segments.slice(0, index + 1).join('/'))}>{segment}</button>)}
    </nav>
    {error ? <p role="alert" className="warning">{error}</p> : !rows ? <p className="empty">Loading files…</p> : rows.length === 0 ? <p className="empty">This folder is empty. Use the file manager to add files.</p> :
      <ul className="project-files">
        {rows.map(item => {
          const path = relative ? `${relative}/${item.name}` : item.name
          return <li key={item.name}><button className="item" onClick={() => {
            if (item.directory) navigate(path)
            else if (folder === '@projects' && !relative && path.endsWith('.md')) openNote(`projects/${path}`)
            else openSource(folder, path)
          }}>{item.directory ? <Folder /> : <FileText />}<span>{item.name}</span></button></li>
        })}
      </ul>}
  </section>
}
