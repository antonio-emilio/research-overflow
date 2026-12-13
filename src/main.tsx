import { lazy, Suspense, useCallback, useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { createRoot } from 'react-dom/client'
import { useGraph } from './graph/useGraph'
import type { Entity } from './graph/model'
import type {Snapshot} from './planning/model'
import type {Request as PlanningRequest} from './planning/io'
import { PenLine, ChartGantt, Camera, Share2, Activity, ArrowUpRight, BookOpen, Braces, CalendarDays, ChevronRight, CircleCheck, ClipboardList, FileText, FlaskConical, Folder, FolderOpen, GitBranch, LayoutDashboard, Library, Menu, Network, PanelLeft, Pin, Plus, Quote, Search, Settings, X } from 'lucide-react'
import { call, filename, localDay, paperPath, paperStatuses, type Bibliography, type Document, type Entry, type Hit, type Opened, type Paper, type Retrieved } from './api'
import { modeLabel, ProjectBrowser, type Mode, type Project } from './Projects'
import { BibtexLibrary } from './BibtexLibrary'
import { addDays, Calendar, isCalendarDay, type CalendarEvent, type CalendarKind } from './Calendar'
import type { DiagramKind } from './Diagram'
import { colorKeys, colorLabel, emptyReading, palette, updatePaper, updateReading, type HighlightColor, type ReadingPreferences } from './reading'
import './style.css'

const Latex = lazy(()=>import('./latex/Studio'))
const Roadmap = lazy(()=>import('./planning/Roadmap'))
const Snapshots = lazy(()=>import('./planning/Snapshots'))
const History = lazy(()=>import('./planning/History'))
const Science=lazy(()=>import('./science/Studio'))
const Graph = lazy(() => import('./graph/Graph'))
const Editor = lazy(() => import('./Editor').then(module => ({ default: module.Editor })))
const DiagramEditor = lazy(() => import('./Diagram').then(module => ({ default: module.DiagramEditor })))
const Reader = lazy(() => import('./Reader').then(module => ({ default: module.Reader })))

const modules = [
  ['Dashboard', LayoutDashboard, ''], ['Literature', Library, 'literature/'], ['Citations', Quote, ''], ['Evidence & Reviews', Network, ''],
  ['LaTeX Studio', PenLine, ''], ['Research Roadmap', ChartGantt, ''], ['Research Snapshots', Camera, ''],
  ['Knowledge Graph', Share2, ''], ['Knowledge', BookOpen, 'knowledge/'], ['Journal', CalendarDays, 'journal/'], ['Code & Projects', Braces, ''],
  ['Experiments', FlaskConical, 'experiments/'], ['Tasks', ClipboardList, 'tasks/'], ['Publications', FileText, 'publications/'],
  ['Search', Search, ''], ['Source Control', GitBranch, ''], ['Settings', Settings, ''], ['Diagrams', Network, 'diagrams/'],
] as const
type Module = typeof modules[number][0]
type Tab = { key: string; title: string; path?: string; id?: string; pinned?: boolean; projectFolder?: string; snapshot?: Snapshot; compare?:string; kind: 'science' | 'latex' | 'roadmap' | 'snapshots' | 'history' | 'graph' | 'file' | 'paper' | 'metadata' | 'diagram' }
type DiagramSummary = { path: string; title: string; kind: DiagramKind | null }
type Task = { path: string; title: string; status: string; priority: string; due: string | null; kind: string; revision: string }
type Meeting = { path: string; title: string; date: string | null }
type Recent = { root: string; name: string }
const taskStatuses = ['Todo', 'Doing', 'Blocked', 'Done']
const editFolders: Partial<Record<Module, string>> = { Knowledge: 'knowledge', Journal: 'journal/meetings', Experiments: 'experiments', Tasks: 'tasks', Publications: 'publications' }
const titleFor = (path: string) => filename(path).replace(/\.md$/, '').replace(/-[0-9a-f]{8}$/, '').replaceAll('-', ' ')
function escapeYaml(value: string) { return JSON.stringify(value) }

function VirtualList<T>({ rows, render, rowHeight = 37 }: { rows: T[]; render: (row: T) => ReactNode; rowHeight?: number }) {
  const ref = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ y: 0, height: 480 })
  useEffect(() => {
    if (!ref.current) return
    const observer = new ResizeObserver(([entry]) => setView(current => ({ ...current, height: entry.contentRect.height })))
    observer.observe(ref.current)
    return () => observer.disconnect()
  }, [])
  const start = Math.min(Math.max(0, rows.length - 1), Math.max(0, Math.floor(view.y / rowHeight) - 6))
  const end = Math.min(rows.length, start + Math.ceil(view.height / rowHeight) + 14)
  return <div className="virtual-list" ref={ref} onScroll={event => {
    const y = event.currentTarget.scrollTop
    setView(current => current.y === y ? current : { ...current, y })
  }}>
    <div style={{ height: rows.length * rowHeight, position: 'relative' }}>
      {rows.slice(start, end).map((row, i) => <div key={start + i} style={{ position: 'absolute', top: (start + i) * rowHeight, height: rowHeight, left: 0, right: 0 }}>{render(row)}</div>)}
    </div>
  </div>
}

function App() {
  const [opened, setOpened] = useState<Opened>()
  const [module, setModule] = useState<Module>('Dashboard')
  const [entries, setEntries] = useState<Entry[]>([])
  const [papers, setPapers] = useState<Paper[]>([])
  const [citationTag, setCitationTag] = useState('')
  const [citationSelection, setCitationSelection] = useState<Set<string>>(() => new Set())
  const [bibtexOpen, setBibtexOpen] = useState(false)
  const [tabs, setTabs] = useState<Tab[]>([])
  const [active, setActive] = useState('')
  const [dirty, setDirty] = useState<Record<string, boolean>>({})
  const [saveRequests, setSaveRequests] = useState<Record<string, number>>({})
  const [generation, setGeneration] = useState(0)
  const [tasks, setTasks] = useState<Task[]>([])
  const [meetings, setMeetings] = useState<Meeting[]>([])
  const [calendarDay, setCalendarDay] = useState(localDay)
  const [journalCalendar, setJournalCalendar] = useState(false)
  const [taskView, setTaskView] = useState('Board')
  const [recordModule, setRecordModule] = useState<Module>('Dashboard')
  const [recordDay, setRecordDay] = useState('')
  const [recordKind, setRecordKind] = useState<CalendarKind | null>(null)
  const [notice, setNotice] = useState('')
  const [working, setWorking] = useState(false)
  const [sidebar, setSidebar] = useState(true)
  const [theme, setTheme] = useState(() => localStorage.getItem('theme') ?? 'Dark')
  const [font, setFont] = useState(() => Number(localStorage.getItem('font') ?? 14))
  const [systemDark, setSystemDark] = useState(() => matchMedia('(prefers-color-scheme: dark)').matches)
  const [dialog, setDialog] = useState<'workspace' | 'clone' | 'entity' | 'project' | 'diagram' | 'quick' | 'commands' | 'library-folder' | null>(null)
  const [diagrams, setDiagrams] = useState<DiagramSummary[]>([])
  const [diagramKind, setDiagramKind] = useState<DiagramKind>('flowchart')
  const [projects, setProjects] = useState<Project[]>([])
  const [selectedProject, setSelectedProject] = useState('')
  const [projectMode, setProjectMode] = useState<Mode>('files')
  const [projectRemote, setProjectRemote] = useState('')
  const [recents, setRecents] = useState<Recent[]>([])
  const [remote, setRemote] = useState('')
  const [initializeClone, setInitializeClone] = useState(false)
  const [name, setName] = useState('')
  const [description, setDescription] = useState('')
  const [filter, setFilter] = useState('')
  const [paperFilter, setPaperFilter] = useState('')
  const [folderFilter, setFolderFilter] = useState('')
  const [reading, setReading] = useState<ReadingPreferences>(emptyReading)
  const [colorDraft, setColorDraft] = useState<Partial<Record<HighlightColor, string>>>({})
  const [split, setSplit] = useState<'none' | 'side' | 'stack'>('none')
  const [second, setSecond] = useState('')
  const scroll = useRef<Tab[]>([])
  const dark = theme === 'Dark' || (theme === 'System' && systemDark)
  const report = useCallback((value: unknown) => setNotice(value instanceof Error ? value.message : String(value)), [])
  const [planRequest,requestPlan]=useState<PlanningRequest>({})
  const [snapshotRequest,requestSnapshot]=useState<PlanningRequest>({})
  const [snapshots,setSnapshots]=useState<Snapshot[]>([])
  const [graphRequest,setGraphRequest]=useState<{id:string;action:string;passage?:string}>({id:'',action:''})
  const [jump,setJump]=useState<{id:string;parent:string;page:number}>()
  const graph=useGraph(opened?.root,generation,!!opened && (tabs.some(t=>['science','latex','graph','roadmap','snapshots','paper'].includes(t.kind)||t.path?.endsWith('.md'))||module==='Knowledge Graph'),report,snapshots)
  const graphNodes=graph.snapshot?.index.nodes
  const unsaved = Object.values(dirty).some(Boolean)

  useEffect(() => { call<Recent[]>('recent_workspaces').then(setRecents).catch(report) }, [report])

  useEffect(() => {
    if (!opened) return
    let cancelled = false
    Promise.all([call<Task[]>('list_tasks'), call<Meeting[]>('list_meetings')]).then(([nextTasks, nextMeetings]) => {
      if (!cancelled) {
        setTasks(nextTasks)
        setMeetings(nextMeetings)
      }
    }).catch(error => { if (!cancelled) report(error) })
    return () => { cancelled = true }
  }, [opened, generation, report])

  useEffect(() => {
    if (!opened) return
    let cancelled = false
    call<[ReadingPreferences, string | null]>('reading_preferences').then(([preferences]) => { if (!cancelled) setReading(preferences) })
      .catch(error => { if (!cancelled) report(error) })
    return () => { cancelled = true }
  }, [opened, generation, report])

  useEffect(() => {
    if (!opened || module !== 'Code & Projects') return
    let cancelled = false
    call<Project[]>('list_projects').then(records => { if (!cancelled) setProjects(records) })
      .catch(error => { if (!cancelled) report(error) })
    return () => { cancelled = true }
  }, [opened, module, generation, report])

  useEffect(() => {
    if (!opened || module !== 'Diagrams') return
    let cancelled = false
    call<DiagramSummary[]>('list_diagrams').then(records => { if (!cancelled) setDiagrams(records) })
      .catch(error => { if (!cancelled) report(error) })
    return () => { cancelled = true }
  }, [opened, module, generation, report])

  useEffect(() => {
    const preference = matchMedia('(prefers-color-scheme: dark)')
    const change = () => setSystemDark(preference.matches)
    preference.addEventListener('change', change)
    return () => preference.removeEventListener('change', change)
  }, [])
  useEffect(() => {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light'
    document.documentElement.style.fontSize = `${font}px`
    localStorage.setItem('theme', theme)
    localStorage.setItem('font', String(font))
  }, [dark, theme, font])

  async function refresh() {
    const [nextEntries, nextPapers] = await Promise.all([call<Entry[]>('files'), call<Paper[]>('list_papers')])
    setEntries(nextEntries)
    setPapers(nextPapers)
  }
  useEffect(() => {
    if (!opened) return
    let stopped = false
    let previous = -1
    let pending = false
    async function update() {
      if (pending || stopped) return
      pending = true
      try {
        const next = await call<number>('generation')
        if (!stopped && next !== previous) {
          const [files, library] = await Promise.all([call<Entry[]>('files'), call<Paper[]>('list_papers')])
          if (stopped) return
          previous = next
          setEntries(files)
          setPapers(library)
          setGeneration(next)
        }
      } catch (error) { if (!stopped) report(error) }
      finally { pending = false }
    }
    void update()
    const timer = setInterval(() => void update(), 1400)
    return () => { stopped = true; clearInterval(timer) }
  }, [opened, report])
  useEffect(() => {
    function preventExit(event: BeforeUnloadEvent) { if (unsaved) { event.preventDefault(); event.returnValue = '' } }
    window.addEventListener('beforeunload', preventExit)
    return () => window.removeEventListener('beforeunload', preventExit)
  }, [unsaved])

  function showGraph(action:string,id?:string,passage?:string){
    const tab=tabs.find(t=>t.key===active)
    const ref=id??(tab?.projectFolder ? 'projects/'+tab.projectFolder+'/files/'+tab.path : tab?.projectFolder===''?'code/'+tab.path:tab?.id||tab?.path||'')
    setGraphRequest({id:ref,action,passage})
    const graphTab:Tab={key:'graph',kind:'graph',title:'Knowledge Graph'}
    if(action==='split'){
      setTabs(current=>current.some(t=>t.kind==='graph')?current:[...current,graphTab])
      setSplit('side');setSecond('graph')
    }else{
      setSplit('none');setSecond('');openTab(graphTab)
    }
  }
  function openLatex(id='',title='LaTeX Studio',path?:string){
    setModule('LaTeX Studio')
    setSplit('none');setSecond('')
    openTab({key:'latex:'+id,id,title,kind:'latex',path})
  }
  const [focusScience,focusOn]=useState({id:''})
  function science(id=''){
    focusOn({id});setModule('Evidence & Reviews');setSplit('none');setSecond('')
    openTab({key:'science',title:'Evidence & Reviews',kind:'science'})
  }
  function openGraphNode(n:Entity){
    if(['matrix','review'].includes(n.type)||graph.snapshot?.store.science?.entities.some(x=>x.id===n.id)){science(n.id);return}
    if(n.meta.manuscript){openLatex(n.meta.manuscript,n.title,n.path.split('/manuscript/')[1]);return}
    if(n.path.endsWith('/manuscript.json')){openLatex(n.id,n.title);return}
    if(n.path.startsWith('roadmaps/')&&n.path.endsWith('/plan.json')){openPlan(n.id);return}
    if(n.type==='research-snapshot'){snapshot({id:n.id});return}
    const paper=papers.find(p=>p.id===(n.parent||n.id))
    if(paper){
      if(n.parent)setJump({id:n.id,parent:n.parent,page:Number(n.meta.page)})
      openPaper(paper);return
    }
    const project=n.path.match(/^projects\/([^/]+)\/files\/(.+)/)
    if(project){openSource(project[1],project[2]);return}
    if(n.path.startsWith('code/')){openSource('',n.path.slice(5));return}
    if(n.meta.folder){setSelectedProject(n.meta.folder);selectModule('Code & Projects');return}
    if(n.path)openFile(n.path)
    else report(n.description||n.id)
  }
  function openPlan(id=''){
    requestPlan({id,nonce:Date.now()})
    setModule('Research Roadmap')
    setSplit('none');setSecond('')
    openTab({key:'roadmap',title:'Research Roadmap',kind:'roadmap'})
  }
  function snapshot(req:PlanningRequest={}){
    requestSnapshot({...req,nonce:Date.now()})
    setModule('Research Snapshots')
    setSplit('none');setSecond('')
    openTab({key:'snapshots',title:'Research Snapshots',kind:'snapshots'})
  }
  function selectModule(next: Module) {
    if(next==='Evidence & Reviews'){science();return}
    if(next==='LaTeX Studio'){openLatex();return}
    if(next==='Research Roadmap'){openPlan();return}
    if(next==='Research Snapshots'){snapshot();return}
    if(next==='Knowledge Graph'){setModule(next);showGraph('global','');return}
    setModule(next)
    setActive('')
    setSecond('')
    setSplit('none')
    setFilter('')
  }
  function openTab(tab: Tab) {
    setTabs(current => current.some(item => item.key === tab.key) ? current : [...current, tab])
    if (second === tab.key) setSecond(active)
    setActive(tab.key)
    setDialog(null)
  }
  function openFile(path: string) {
    const manuscript=path.match(/^publications\/([a-f0-9-]{36})\/(?:manuscript\/(.+)|manuscript\.json)$/)
    if(manuscript){openLatex(manuscript[1],filename(path),manuscript[2]);return}
    if (path.startsWith('diagrams/') && path.endsWith('.diagram.json')) {
      const title = diagrams.find(diagram => diagram.path === path)?.title ?? filename(path).replace(/-[0-9a-f]{12}\.diagram\.json$/, '').replaceAll('-', ' ')
      openTab({ key: path, title, path, kind: 'diagram' })
      return
    }
    const paper = papers.find(item => paperPath(item.id) === path || `literature/papers/${item.id}/paper.yaml` === path || `literature/papers/${item.id}/annotations.json` === path)
    if (paper) { openPaper(paper, path.endsWith('paper.yaml')); return }
    openTab({ key: path, title: filename(path), path, kind: 'file' })
  }
  function openSource(folder: string, path: string) {
    openTab({ key: `project:${folder}:${path}`, title: filename(path), path, kind: 'file', projectFolder: folder })
  }
  function newDiagram() {
    setName('')
    setDiagramKind('flowchart')
    setNotice('')
    setDialog('diagram')
  }
  async function createDiagram(event: FormEvent) {
    event.preventDefault()
    const title = name.trim()
    if (!title || working) return
    setWorking(true)
    setNotice('')
    try {
      const path = await call<string>('create_diagram', { title, kind: diagramKind })
      setDiagrams(current => [...current, { path, title, kind: diagramKind }])
      openTab({ key: path, title, path, kind: 'diagram' })
    } catch (error) { report(error) }
    finally { setWorking(false) }
  }
  function newProject() {
    setName('')
    setNotice('')
    setProjectMode('files')
    setProjectRemote('')
    setDialog('project')
  }
  async function createProject(event: FormEvent) {
    event.preventDefault()
    if (working || !name.trim()) return
    setWorking(true)
    setNotice('')
    try {
      const project = await call<Project | null>('create_project', {
        name: name.trim(), mode: projectMode, remote: projectMode === 'git' ? projectRemote.trim() : null, date: localDay(),
      })
      if (!project) return
      setProjects(current => [...current.filter(item => item.folder !== project.folder), project].sort((a, b) => a.title.localeCompare(b.title)))
      setSelectedProject(project.folder)
      setActive('')
      setDialog(null)
    } catch (error) { report(error) }
    finally { setWorking(false) }
  }
  function openPaper(paper: Paper, metadata = false) {
    metadata = metadata || !paper.checksum
    openTab({ key: `${metadata ? 'metadata' : 'paper'}:${paper.id}`, title: metadata ? `${paper.title} · Metadata` : paper.title, id: paper.id, path: paperPath(paper.id), kind: metadata ? 'metadata' : 'paper' })
  }
  function closeTab(key: string) {
    const target = tabs.find(tab => tab.key === key)
    if (!target || (dirty[key] && !window.confirm('Discard unsaved changes in this tab?'))) return
    scroll.current = [target, ...scroll.current.filter(tab => tab.key !== key)].slice(0, 20)
    setDirty(current => ({ ...current, [key]: false }))
    const remaining = tabs.filter(tab => tab.key !== key)
    setTabs(remaining)
    if (active === key) setActive(remaining.find(tab => tab.key !== second)?.key ?? second)
    if (second === key || remaining.length < 2) { setSecond(''); setSplit('none') }
  }
  async function chooseWorkspace(mode: 'open' | 'create' | 'clone' | 'recent', target?: string) {
    if (unsaved && !window.confirm('Discard unsaved changes and switch workspaces?')) return
    setWorking(true)
    setNotice('')
    try {
      const next = await call<Opened | null>('select_workspace', {
        mode, name, description, target: target ?? null, initializeIfMissing: mode === 'clone' && initializeClone,
      })
      if (!next) return
      setOpened(next)
      setTabs([])
      setSnapshots([]);requestPlan({});requestSnapshot({})
      setJump(undefined)
      setGraphRequest({id:'',action:''})
      setDirty({})
      setSaveRequests({})
      setEntries([])
      setPapers([])
      setBibtexOpen(false)
      setCitationTag('')
      setCitationSelection(new Set())
      setTasks([])
      setMeetings([])
      setCalendarDay(localDay())
      setJournalCalendar(false)
      setTaskView('Board')
      setReading(emptyReading)
      setColorDraft({})
      setFolderFilter('')
      setProjects([])
      setDiagrams([])
      setSelectedProject('')
      setNotice('')
      setDialog(null)
      scroll.current = []
      selectModule('Dashboard')
      setRecents(await call<Recent[]>('recent_workspaces'))
    } catch (error) { report(error) }
    finally { setWorking(false) }
  }
  async function attachPaper(id: string) {
    if (working) return
    setWorking(true)
    try {
      const paper = await call<Paper | null>('attach_paper_pdf', { id })
      if (paper) {
        await refresh()
        openPaper(paper)
        report('PDF attached to the existing article')
      }
    } catch (error) { report(error) }
    finally { setWorking(false) }
  }

  async function importPaper() {
    setWorking(true)
    try {
      const paper = await call<Paper | null>('import_paper')
      if (paper) {
        if (module === 'Literature' && folderFilter && folderFilter !== ':uncategorized') {
          try {
            await updatePaper(paper.id, latest => ({ ...latest, collections: [...new Set([...latest.collections, folderFilter])] }))
          } catch (error) { report(error) }
        }
        await refresh()
        setModule('Literature')
        openPaper(paper, true)
      }
    } catch (error) { report(error) }
    finally { setWorking(false) }
  }
  async function createDocument(event?: FormEvent, daily = false) {
    event?.preventDefault()
    const folder = daily ? 'journal/daily' : editFolders[recordModule]
    const title = daily ? localDay() : name.trim()
    if (!title || !folder || working) return
    if (!daily && recordDay && !isCalendarDay(recordDay)) { report('Select a valid date.'); return }
    const id = crypto.randomUUID()
    const slug = title.toLowerCase().normalize('NFKD').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 65)
    const path = `${folder}/${daily ? slug : `${slug || 'record'}-${id.slice(0,8)}`}.md`
    const kind = folder.split('/')[0]
    const body: Record<string, string> = {
      journal: daily ? '## Research activity\n\n## Findings\n\n## Next steps\n' : '## Attendees\n\n## Discussion\n\n## Decisions\n\n## Action items\n',
      tasks: '## Outcome\n\n## Checklist\n\n- [ ] \n',
      experiments: '## Hypothesis\n\n## Setup\n\n- Repository\n- Commit\n- Environment\n- Parameters\n\n## Results\n\n## Interpretation\n',
      publications: '## Venue and deadline\n\n## Manuscript\n\n## Evidence\n\n## Reviewer responses\n',
    }
    setWorking(true)
    try {
      if (!daily || !entries.some(entry => entry.path === path)) {
        let custom: string | undefined
        try { custom = (await call<Document>('read_file', { path: `templates/${daily ? 'daily' : kind}.md` })).text }
        catch { /* A workspace template is optional. */ }
        const content = custom?.replace(/\{\{(title|id|date)\}\}/g, (_, key: string) => ({ title, id, date: localDay() })[key] ?? '') ??
          `---\nid: ${id}\ntitle: ${escapeYaml(title)}\ncreated: ${localDay()}${kind === 'tasks' ? '\nstatus: Todo\npriority: Medium\ndue: null' : ''}\n---\n\n# ${title}\n\n${body[kind] ?? ''}`
        const schedule = !daily && recordKind && recordDay ? { kind: recordKind, date: recordDay } : null
        await call('save_file', { path, text: content, revision: null, schedule })
      }
      await refresh()
      if (!daily && recordDay && (journalCalendar && module === 'Journal' || taskView === 'Calendar' && module === 'Tasks')) setCalendarDay(recordDay)
      openFile(path)
    } catch (error) { report(error) }
    finally { setWorking(false) }
  }
  function promptEntity(next: Module = module, date?: string, kind?: CalendarKind) {
    setRecordModule(next)
    setName('')
    setRecordKind(kind ?? (next === 'Journal' ? 'meeting' : next === 'Tasks' ? 'task' : null))
    setRecordDay(date ?? (next === 'Journal' ? localDay() : ''))
    setDialog('entity')
  }
  function createCalendarRecord(kind: CalendarKind, day: string) {
    promptEntity(kind === 'meeting' ? 'Journal' : 'Tasks', day, kind)
  }
  function requestSave() {
    if (active) setSaveRequests(current => ({ ...current, [active]: (current[active] ?? 0) + 1 }))
  }

  useEffect(() => {
    function keyboard(event: KeyboardEvent) {
      if (!opened || !(event.ctrlKey || event.metaKey)) return
      const key = event.key.toLowerCase()
      if(event.defaultPrevented)return
      if (!['p', 's', 'w', 'tab', 'b'].includes(key) && !(key === 'f' && event.shiftKey)) return
      event.preventDefault()
      if (key === 'p') { setFilter(''); setDialog(event.shiftKey ? 'commands' : 'quick') }
      else if (key === 's') requestSave()
      else if (key === 'w' && active) closeTab(active)
      else if (key === 'tab' && tabs.length) setActive(tabs[(tabs.findIndex(tab => tab.key === active) + (event.shiftKey ? -1 + tabs.length : 1)) % tabs.length].key)
      else if (key === 'b') setSidebar(!sidebar)
      else if (key === 'f') selectModule('Search')
    }
    document.addEventListener('keydown', keyboard)
    return () => document.removeEventListener('keydown', keyboard)
  })

  const citationTags = [...new Set(papers.flatMap(paper => paper.tags).filter(Boolean))].sort((a, b) => a.localeCompare(b))
  const visibleCitations = citationTags.includes(citationTag) ? papers.filter(paper => paper.tags.includes(citationTag)) : papers
  const selectedCitations = papers.filter(paper => citationSelection.has(paper.id)).map(paper => paper.id)
  const hiddenCitations = selectedCitations.length - visibleCitations.filter(paper => citationSelection.has(paper.id)).length

  function changeCitationSelection(ids: string[], selected: boolean) {
    setCitationSelection(current => {
      const next = new Set(current)
      for (const id of ids) {
        if (selected) next.add(id)
        else next.delete(id)
      }
      return next
    })
  }

  async function exportCitations(ids?: string[]) {
    setWorking(true)
    try {
      if (ids) {
        const path = await call<string | null>('export_selected_bib', { ids })
        if (path) report(`Exported ${ids.length} references to ${filename(path)}`)
        return
      }
      let revision: string | null = null
      if (entries.some(entry => entry.path === 'references.bib')) {
        if (!window.confirm('Regenerate references.bib from article metadata?')) return
        revision = (await call<Document>('read_file', { path: 'references.bib' })).revision
      }
      await call('export_bib', { revision })
      report('Exported references.bib')
      await refresh()
    } catch (error) { report(error) }
    finally { setWorking(false) }
  }

  const visibleFiles = entries.filter(entry => {
    const prefix = modules.find(item => item[0] === module)?.[2]
    return (prefix ? entry.path.startsWith(prefix) : module === 'Code & Projects' ? /^(code|projects)\//.test(entry.path) : true) &&
      entry.path.toLowerCase().includes(filter.toLowerCase())
  })
  const diagramImages = entries.filter(entry => /^assets\/diagrams\/[^/]+\.png$/.test(entry.path)).map(entry => entry.path)
  const visibleDiagrams = diagrams.filter(diagram => diagram.title.toLowerCase().includes(filter.toLowerCase()))
  const libraryFolders = [...new Set([...reading.folders, ...papers.flatMap(paper => paper.collections)]
    .flatMap(folder => folder.split('/').map((_, index, parts) => parts.slice(0, index + 1).join('/')).filter(Boolean)))].sort()
  const visiblePapers = papers.filter(paper =>
    [paper.title, ...paper.authors, ...paper.tags, ...paper.collections].join(' ').toLowerCase().includes(filter.toLowerCase()) &&
    (!paperFilter || paper.status === paperFilter) &&
    (!folderFilter || (folderFilter === ':uncategorized' ? !paper.collections.length
       : paper.collections.some(folder => folder === folderFilter || folder.startsWith(folderFilter + '/')))))


  if (!opened) return <div className="welcome">
    <div className="welcome-brand"><Library /><span>Research Studio</span></div>
    <main>
      <div className="welcome-copy"><Library /><h1>Your research workspace</h1><p>Read papers, connect findings, and keep a Git history of your research in a folder you choose.</p></div>
      <div className="welcome-actions">
        <button className="primary" disabled={working} onClick={() => void chooseWorkspace('open')}><FolderOpen /> Open workspace <ArrowUpRight /></button>
        <button disabled={working} onClick={() => { setName(''); setDescription(''); setDialog('workspace') }}><Plus /> Create workspace <ChevronRight /></button>
        <button disabled={working} onClick={() => { setName(''); setRemote(''); setNotice(''); setInitializeClone(false); setDialog('clone') }}><GitBranch /> Clone workspace <ChevronRight /></button>
        {!!recents.length && <section className="recents"><h2>Recent workspaces</h2>{recents.map(recent =>
          <button key={recent.root} className="item" disabled={working} onClick={() => void chooseWorkspace('recent', recent.root)}><Folder /><span>{recent.name}<small>{recent.root}</small></span></button>)}</section>}
      </div>
    </main>
    {notice && <div className="notice" role="status">{notice}<button title="Dismiss" onClick={() => setNotice('')}><X /></button></div>}
    {dialog === 'workspace' && <Modal title="Create workspace" close={() => setDialog(null)}>
      <form onSubmit={event => { event.preventDefault(); void chooseWorkspace('create') }}>
        <label>Workspace name<input autoFocus value={name} onChange={event => setName(event.target.value)} required /></label>
        <label>Description<textarea value={description} onChange={event => setDescription(event.target.value)} /></label>
        <button className="primary" disabled={working}>Choose workspace folder</button>
      </form>
    </Modal>}
    {dialog === 'clone' && <Modal title="Clone workspace" close={() => setDialog(null)}>
      <form onSubmit={event => { event.preventDefault(); void chooseWorkspace('clone', remote.trim()) }}>
        <label>Git URL or absolute repository path<input value={remote} onChange={event => setRemote(event.target.value)} required /></label>
        <label>New folder name<input value={name} onChange={event => setName(event.target.value)} required /></label>
        <label className="checkbox-label"><input type="checkbox" checked={initializeClone} onChange={event => setInitializeClone(event.target.checked)} /> Set up as a workspace if needed</label>
        {notice && <p role="alert" className="warning">{notice}</p>}
        <button className="primary" disabled={working}>{working ? 'Cloning…' : 'Choose parent folder'}</button>
      </form>
    </Modal>}
  </div>

  const today = localDay()
  const deadlineHorizon = addDays(today, 14)
  const calendarEvents: CalendarEvent[] = []
  for (const task of tasks) {
    if (isCalendarDay(task.due)) calendarEvents.push({
      path: task.path, title: task.title, date: task.due, kind: task.kind === 'deadline' ? 'deadline' : 'task', done: task.status === 'Done',
    })
  }
  const upcoming = calendarEvents.filter(event => !event.done && event.date >= today && event.date <= deadlineHorizon)
    .sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title))
  for (const meeting of meetings) {
    if (isCalendarDay(meeting.date)) calendarEvents.push({ path: meeting.path, title: meeting.title, date: meeting.date, kind: 'meeting' })
  }
  const calendar = <Calendar events={calendarEvents} day={calendarDay} selectDay={setCalendarDay} open={openFile} create={createCalendarRecord} />
  const dashboard = <div className="dashboard">
    <header><div><p className="section-label"><Activity /> Workspace overview</p><h1>{opened.workspace.name}</h1>{opened.workspace.description && <p>{opened.workspace.description}</p>}</div><button className="primary" disabled={working} onClick={() => void importPaper()}><Plus /> Import paper</button></header>
    <div className="stats">
      {[
        ['Papers', papers.length, Library, 'Literature'],
        ['To read', papers.filter(paper => ['Inbox', 'To read'].includes(paper.status)).length, BookOpen, 'Literature'],
        ['Reading', papers.filter(paper => paper.status === 'Reading').length, FileText, 'Literature'],
        ['Task records', entries.filter(entry => entry.path.startsWith('tasks/')).length, ClipboardList, 'Tasks'],
      ].map(([label, count, Icon, target]) => {
        const StatIcon = Icon as typeof Library
        return <button className="stat" key={String(label)} onClick={() => selectModule(target as Module)}><StatIcon /><strong>{String(count)}</strong><span>{String(label)}</span></button>
      })}
    </div>
    <div className="dashboard-grid">
      <section className="upcoming-deadlines"><h2>Deadlines in the next two weeks</h2>
        {upcoming.length ? upcoming.map(event => <button className="item" key={event.path} onClick={() => openFile(event.path)}>
          <CalendarDays /><span>{event.title}<small>Due {event.date}</small></span><ChevronRight />
        </button>) : <p className="empty">No upcoming deadlines.</p>}
        <button onClick={() => { setTaskView('Calendar'); setCalendarDay(today); selectModule('Tasks') }}>Open calendar</button>
      </section>
      <section><h2>Continue reading</h2>{papers.filter(paper => paper.page > 1 || paper.status === 'Reading').slice(0, 6).map(paper =>
        <button className="item" key={paper.id} onClick={() => openPaper(paper)}><BookOpen /><span>{paper.title}<small>Page {paper.page} · {paper.status}</small></span><ChevronRight /></button>)}
        {!papers.some(paper => paper.page > 1 || paper.status === 'Reading') && <p className="empty">Papers in progress appear here.</p>}
      </section>
      <section><h2>Quick actions</h2>
        <button className="item" onClick={() => promptEntity('Knowledge')}><FileText /> Create note <ChevronRight /></button>
        <button className="item" disabled={working} onClick={() => void createDocument(undefined, true)}><CalendarDays /> Open today’s journal <ChevronRight /></button>
        <button className="item" onClick={() => promptEntity('Tasks')}><ClipboardList /> Create task <ChevronRight /></button>
        <button className="item" onClick={() => promptEntity('Experiments')}><FlaskConical /> Register experiment <ChevronRight /></button>
        <button className="item" onClick={() => selectModule('Source Control')}><GitBranch /> Review Git changes <ChevronRight /></button>
      </section>
    </div>
  </div>

  function openColorLabels() {
    selectModule('Settings')
  }
  function openFolderForm() {
    setName('')
    setNotice('')
    setDialog('library-folder')
  }
  async function saveLibraryPreferences(event: FormEvent) {
    event.preventDefault()
    if (working) return
    const folder = name.trim()
    setWorking(true)
    setNotice('')
    try {
      const next = await updateReading(current => ({ ...current, folders: [...new Set([...current.folders, folder])].sort() }))
      setReading(next)
      setFolderFilter(folder)
      setDialog(null)
    } catch (error) { report(error) }
    finally { setWorking(false) }
  }

  async function saveColorLabels(event: FormEvent) {
    event.preventDefault()
    if (working || !Object.keys(colorDraft).length) return
    setWorking(true)
    try {
      const labels = Object.fromEntries(Object.entries(colorDraft).map(([color, label]) => [color, label.trim()]))
      setReading(await updateReading(current => ({ ...current, colors: { ...current.colors, ...labels } })))
      setColorDraft({})
      report('Highlight categories saved')
    } catch (error) { report(error) }
    finally { setWorking(false) }
  }

  function renderTab(tab: Tab) {
    if(tab.kind==='roadmap')return <Roadmap markDirty={value=>setDirty(current=>current.roadmap===value?current:{...current,roadmap:value})} generation={generation} paths={entries.map(e=>e.path)} index={graph.snapshot?.index} events={calendarEvents} request={planRequest} open={id=>{const n=graphNodes?.get(id);if(n)openGraphNode(n);else openFile(id)}} snapshot={snapshot} report={report} createTask={(date,kind='task')=>promptEntity(kind==='meeting'?'Journal':'Tasks',date,kind)} graph={id=>showGraph('local',id)}/>
    if(tab.kind==='snapshots')return <Snapshots request={snapshotRequest} report={report} unsaved={unsaved} index={graph.snapshot?.index} onCatalog={setSnapshots} roadmap={openPlan} open={(s,compare)=>openTab({kind:'history',snapshot:s,compare,key:'history:'+s.commit+':'+(compare||''),title:'◷ '+s.title})}/>
    if(tab.kind==='history'&&tab.snapshot)return <History item={tab.snapshot} compareTo={tab.compare||''} unsaved={unsaved} report={report}/>
    if(tab.kind==='science')return graph.snapshot?<Science {...graph.snapshot} focus={focusScience} save={graph.save} read={openPaper} open={openGraphNode} papers={papers} graph={id=>showGraph('local',id)} refresh={refresh} plan={openPlan}/>:<p className="empty">Indexing workspace…</p>
    if(tab.kind==='graph')return graph.snapshot?<Graph {...graph.snapshot} request={graphRequest} save={graph.save} rebuild={graph.rebuild} open={openGraphNode} report={report}/>:<p className="empty">Indexing research files…</p>
    const paper = papers.find(item => item.id === tab.id)
    const markDirty = (value: boolean) => setDirty(current => current[tab.key] === value ? current : { ...current, [tab.key]: value })
    if(tab.kind==='latex')return <Latex science={graph.snapshot?.store.science} id={tab.id||''} initial={tab.path} dark={dark} report={report} entries={entries} papers={papers} nodes={graphNodes} openProject={openLatex} open={id=>{const node=graphNodes?.get(id);if(node)openGraphNode(node);else{const paper=papers.find(p=>p.id===id);if(paper)openPaper(paper);else openFile(id)}}} markDirty={markDirty} saveRequest={saveRequests[tab.key]??0} git={()=>selectModule('Source Control')} snapshot={snapshot} roadmap={openPlan}/>
    if (tab.kind === 'diagram' && tab.path) return <DiagramEditor path={tab.path} onDirty={markDirty}
      saveRequest={saveRequests[tab.key] ?? 0} report={report} />
    if (tab.kind === 'metadata' && tab.id) return <Metadata attachPdf={attachPaper} attaching={working} folders={libraryFolders} id={tab.id} generation={generation} report={report} onSaved={refresh} onDirty={markDirty} saveRequest={saveRequests[tab.key] ?? 0} />
    if (tab.projectFolder === undefined && tab.path?.toLowerCase().endsWith('.pdf')) {
      if (tab.id && !paper) return <p className="empty">Loading article metadata…</p>
      return <div className="paper-tab">
        {paper && <div className="toolbar"><BookOpen /><strong>{paper.title}</strong><span className="pill">{paper.status}</span><button onClick={() => openPaper(paper, true)}>Edit metadata</button><button onClick={()=>science(paper.id)}>Provenance</button></div>}
        <Reader evidence={id=>{
          science(id)
          setActive(tab.key);setSplit('side');setSecond('science')
        }} jump={jump?.parent===paper?.id?jump:undefined} connections={id=>graph.snapshot?.index.adj.get(id)?.length??0} graph={(id,action,passage)=>showGraph(action,id,passage)} path={tab.path} paper={paper} report={report} preferences={reading} editColors={openColorLabels} onNotesDirty={markDirty} saveRequest={saveRequests[tab.key] ?? 0} onPage={paper ? async page => {
          try {
            const [latest, revision] = await call<[Paper, string]>('paper_document', { id: paper.id })
            if (latest.page !== page) await call('save_paper', { paper: { ...latest, page }, revision })
          } catch (error) { report(error) }
        } : undefined} />
      </div>
    }
    if (tab.path) return <Editor entities={graphNodes} openEntity={openGraphNode} diagramImages={diagramImages} path={tab.path} projectFolder={tab.projectFolder} dark={dark} report={report} generation={generation}
      dirty={!!dirty[tab.key]} onDirty={markDirty} saveRequest={saveRequests[tab.key] ?? 0} />
    return null
  }

  return <div className="desktop">
    <div className="topbar"><div className="brand"><Library /> Research Studio</div>
      <button onClick={() => { setFilter(''); setDialog('commands') }}><Menu /> Commands</button>
      <button onClick={() => void chooseWorkspace('open')} disabled={working}><FolderOpen /> Open workspace</button>
      <div className="spacer" />
      <button className="quick-open" onClick={() => { setFilter(''); setDialog('quick') }}><Search /> Quick open <kbd>Ctrl P</kbd></button>
    </div>
    <div className="workbench">
      <nav className="activity-bar" aria-label="Modules">
        {modules.map(([label, Icon]) => <button key={label} title={label} aria-label={label} aria-current={module === label ? 'page' : undefined} onClick={() => selectModule(label)}><Icon /></button>)}
      </nav>
      {sidebar && !['Evidence & Reviews','LaTeX Studio','Knowledge Graph','Research Roadmap','Research Snapshots'].includes(module) && <aside className="sidebar">
        <div className="side-heading"><span>{module === 'Dashboard' ? 'Workspace' : module}</span><button title="Hide sidebar" onClick={() => setSidebar(false)}><PanelLeft /></button></div>
        <div className="side-name"><Folder /> {opened.workspace.name}</div>
        {module === 'Literature' ? <>
          <div className="side-tools"><input aria-label="Filter papers" placeholder="Filter papers" value={filter} onChange={event => setFilter(event.target.value)} /><button title="Import PDF" disabled={working} onClick={() => void importPaper()}><Plus /></button></div>
          <select aria-label="Filter by reading status" value={paperFilter} onChange={event => setPaperFilter(event.target.value)}><option value="">All reading statuses</option>{paperStatuses.map(status => <option key={status}>{status}</option>)}</select>
          <div className="side-tools"><select aria-label="Library folder" value={folderFilter} onChange={e => { setFolderFilter(e.target.value); setActive('') }}>
            <option value="">All folders</option><option value=":uncategorized">Uncategorized</option>
            {libraryFolders.map(folder => <option key={folder} value={folder}>{folder}</option>)}
          </select><button title="New library folder" onClick={openFolderForm}><Plus /></button></div>
          <VirtualList rows={visiblePapers} render={paper => <button className="tree-item" title={paper.title} onClick={() => openPaper(paper)}><BookOpen /><span>{paper.title}</span></button>} />
        </> : module === 'Diagrams' ? <>
          <div className="side-tools"><input aria-label="Filter diagrams" placeholder="Filter diagrams" value={filter} onChange={event => setFilter(event.target.value)} /><button title="New diagram" onClick={newDiagram}><Plus /></button></div>
          <VirtualList rows={visibleDiagrams} render={diagram => <button className="tree-item" onClick={() => openFile(diagram.path)}><Network /><span>{diagram.title}</span></button>} />
        </> : module === 'Code & Projects' ? <>
          <div className="side-tools"><button className="primary" onClick={newProject}><Plus /> New project</button></div>
          <div className="project-selector">
            <button className="tree-item" aria-current={selectedProject === '' ? 'true' : undefined} onClick={() => { setSelectedProject(''); setActive('') }}><Folder /><span>Workspace code</span></button>
            <button className="tree-item" aria-current={selectedProject === '@projects' ? 'true' : undefined} onClick={() => { setSelectedProject('@projects'); setActive('') }}><Folder /><span>Existing project records</span></button>
            {projects.map(project => <button key={project.folder} className="tree-item" aria-current={selectedProject === project.folder ? 'true' : undefined} title={project.title} onClick={() => {
              setSelectedProject(project.folder); setActive('')
            }}>{project.mode === 'git' ? <GitBranch /> : <Folder />}<span>{project.title}<small>{modeLabel[project.mode]}</small></span></button>)}
          </div>
        </> : !['Settings','Citations','Search','Source Control'].includes(module) ? <>
          <div className="side-tools"><input aria-label="Filter files" placeholder="Filter files" value={filter} onChange={event => setFilter(event.target.value)} />{editFolders[module] && <button title="New record" onClick={() => promptEntity()}><Plus /></button>}</div>
          <VirtualList rows={visibleFiles} render={file => <button className="tree-item" title={file.path} onClick={() => openFile(file.path)}><FileText /><span>{file.path}</span></button>} />
        </> : null}
      </aside>}
      <main className="workspace">
        <div className="tabbar" aria-label="Open documents">
          <button className={!active ? 'selected' : ''} onClick={() => setActive('')}><LayoutDashboard /> {module}</button>
          {tabs.map(tab => <div key={tab.key} className={`tab ${active === tab.key ? 'selected' : ''}`} draggable onDragStart={event => event.dataTransfer.setData('text/plain', tab.key)} onDragOver={event => event.preventDefault()} onDrop={event => {
            const key = event.dataTransfer.getData('text/plain')
            const item = tabs.find(candidate => candidate.key === key)
            if (!item || key === tab.key) return
            const reordered = tabs.filter(candidate => candidate.key !== key)
            reordered.splice(reordered.findIndex(candidate => candidate.key === tab.key), 0, item)
            setTabs(reordered)
          }}><button onClick={() => { if (second === tab.key) setSecond(active); setActive(tab.key) }}>{tab.pinned && <Pin />}{tab.title}{dirty[tab.key] && ' •'}</button>
            {!tab.pinned && <button className="tab-close" title={`Close ${tab.title}`} onClick={() => closeTab(tab.key)}><X /></button>}</div>)}
        </div>
        {active && <div className="pane-tools">
          {!['graph','roadmap','snapshots','history'].includes(tabs.find(t=>t.key===active)?.kind||'')&&<>
          <select aria-label="Research actions" value="" onChange={e=>{
            const t=tabs.find(t=>t.key===active)!
            const path=t.projectFolder?'projects/'+t.projectFolder+'/files/'+t.path:t.path
            const id=t.id||[...graphNodes?.values()||[]].find(n=>n.path===path)?.id||path||''
            if(e.target.value==='plan')openPlan(id)
            else snapshot({title:t.title,links:[id]})
          }}><option value="">Research</option><option value="plan">Show / add to roadmap</option><option value="snapshot">Create snapshot</option></select>
          <select aria-label="Knowledge Graph actions" value="" onChange={e=>showGraph(e.target.value)}>
            <option value="">Knowledge Graph</option><option value="local">Open local graph</option><option value="split">Graph beside document</option><option value="add">Add relationship</option><option value="concept">Create concept</option>
          </select></>}
          <button onClick={() => setTabs(current => current.map(tab => tab.key === active ? { ...tab, pinned: !tab.pinned } : tab))}><Pin /> {tabs.find(tab => tab.key === active)?.pinned ? 'Unpin' : 'Pin'}</button>
          <select aria-label="Split editor" value={split} disabled={tabs.length < 2} onChange={event => {
            const next = event.target.value as typeof split
            setSplit(next)
            setSecond(next === 'none' ? '' : tabs.find(tab => tab.key !== active)?.key ?? '')
          }}><option value="none">Single pane</option><option value="side">Split side by side</option><option value="stack">Split top and bottom</option></select>
          {split !== 'none' && <select aria-label="Second document" value={second} onChange={event => setSecond(event.target.value)}>{tabs.filter(tab => tab.key !== active).map(tab => <option key={tab.key} value={tab.key}>{tab.title}</option>)}</select>}
        </div>}
        {!active && <div className="module-page">
          {module==='LaTeX Studio'||module==='Research Roadmap'||module==='Research Snapshots'?<button onClick={()=>selectModule(module)}>Open {module}</button>:module === 'Knowledge Graph' ? <button onClick={()=>showGraph('global','')}>Open Knowledge Graph</button> : module === 'Dashboard' ? dashboard
            : module === 'Source Control' ? <GitPanel snapshot={()=>snapshot()} report={report} unsaved={unsaved} generation={generation} />
            : module === 'Search' ? <SearchPanel openFile={openFile} report={report} />
            : module === 'Literature' && bibtexOpen ? <BibtexLibrary back={() => setBibtexOpen(false)} refresh={refresh} openPaper={id => {
              const paper = papers.find(item => item.id === id)
              if (paper) openPaper(paper, true)
              else report('This article is no longer in the library')
            }} />
            : module === 'Literature' ? <section className="module-content"><header><h1>{folderFilter && folderFilter !== ':uncategorized' ? folderFilter : 'Literature'}</h1><div className="library-actions"><button onClick={openFolderForm}><Folder /> New folder</button><button onClick={() => setBibtexOpen(true)}>Import BibTeX</button><button className="primary" disabled={working} onClick={() => void importPaper()}><Plus /> Import PDF</button></div></header>
              {!visiblePapers.length && <p className="empty">{papers.length ? 'No papers match these filters.' : 'Import a PDF or BibTeX file to start your library.'}</p>}
              <VirtualList rows={visiblePapers} rowHeight={57} render={paper => <div className="library-row"><button className="item" onClick={() => openPaper(paper)}><BookOpen /><span>{paper.title}<small>{[paper.authors.join(', '), paper.year, paper.tags.join(', '), paper.collections.join(', ')].filter(Boolean).join(' · ') || 'No author or year recorded'}</small></span></button><span className="pill">{paper.checksum ? paper.status : 'Metadata only'}</span><button onClick={() => openPaper(paper, true)}>Metadata</button></div>} />
            </section>
            : module === 'Citations' ? <section className="module-content"><header><h1>Citations</h1><div className="toolbar">
              <button disabled={working || !papers.length} onClick={() => void exportCitations()}>Export all</button>
              <button className="primary" disabled={working || !selectedCitations.length} onClick={() => void exportCitations(selectedCitations)}>Export selected BibTeX</button>
            </div></header>
              {!!papers.length && <div className="citation-filters">
                <label>Tag<select value={citationTags.includes(citationTag) ? citationTag : ''} onChange={event => setCitationTag(event.target.value)}>
                  <option value="">All tags</option>{citationTags.map(tag => <option key={tag}>{tag}</option>)}
                </select></label>
                <button disabled={!visibleCitations.length || visibleCitations.every(paper => citationSelection.has(paper.id))} onClick={() => changeCitationSelection(visibleCitations.map(paper => paper.id), true)}>Select visible</button>
                <button disabled={!selectedCitations.length} onClick={() => setCitationSelection(new Set())}>Clear selection</button>
                <span role="status">{selectedCitations.length} selected · {visibleCitations.length} shown{hiddenCitations > 0 && ` · ${hiddenCitations} selected outside this tag`}</span>
              </div>}
              {!visibleCitations.length && <p className="empty">{papers.length ? 'No references match this tag.' : 'Imported papers provide bibliographic references.'}</p>}
              <VirtualList rows={visibleCitations} rowHeight={55} render={paper => <div className="library-row">
                <input type="checkbox" aria-label={`Select ${paper.title}`} checked={citationSelection.has(paper.id)} onChange={event => changeCitationSelection([paper.id], event.target.checked)} />
                <button className="item" onClick={() => openPaper(paper)}><Quote /><span>{paper.title}<small>{[paper.citation_key, ...paper.tags].join(' · ')}</small></span></button>
                <button onClick={() => void navigator.clipboard.writeText(`[@${paper.citation_key}]`).then(() => report('Citation copied')).catch(report)}>Copy citation</button>
              </div>} />
            </section>
            : module === 'Settings' ? <section className="module-content"><h1>Settings</h1><p className="path-label">{opened.root}</p><div className="settings"><label>Theme<select value={theme} onChange={event => setTheme(event.target.value)}><option>Dark</option><option>Light</option><option>System</option></select></label><label>Interface font size<input type="number" min="12" max="22" value={font} onChange={event => { const value = event.target.valueAsNumber; if (value >= 12 && value <= 22) setFont(value) }} /></label></div>
              <form className="highlight-settings" onSubmit={saveColorLabels}>
                <h2>Highlight categories</h2>
                <p>These labels apply to highlights throughout this workspace.</p>
                <div className="highlight-settings-grid">
                  {colorKeys.map(color => <label key={color}><span><i className="color-swatch" style={{ background: palette[color].fill }} /> {palette[color].name}</span>
                    <input value={colorDraft[color] ?? colorLabel(reading, color)} disabled={working} required maxLength={80}
                      onChange={e => setColorDraft(current => ({ ...current, [color]: e.target.value }))} />
                  </label>)}
                </div>
                <button className="primary" disabled={working || !colorKeys.some(color => colorDraft[color] !== undefined && colorDraft[color]?.trim() !== colorLabel(reading, color))}>Save highlight categories</button>
              </form>
            </section>
            : module === 'Diagrams' ? <section className="module-content">
              <header><h1>Diagrams</h1><button className="primary" onClick={newDiagram}><Plus /> New diagram</button></header>
              {!visibleDiagrams.length && <p className="empty">{diagrams.length ? 'No diagrams match your filter.' : 'Create a flowchart or a mind map.'}</p>}
              <VirtualList rows={visibleDiagrams} rowHeight={54} render={diagram => <button className="item" onClick={() => openFile(diagram.path)}><Network /><span>{diagram.title}<small>{diagram.kind === 'mindmap' ? 'Mind map' : diagram.kind === 'flowchart' ? 'Flowchart' : 'Needs review'}</small></span></button>} />
            </section>
            : module === 'Tasks' ? <TaskBoard tasks={tasks} view={taskView} setView={setTaskView} calendar={calendar} dirty={dirty} create={() => promptEntity('Tasks', taskView === 'Calendar' ? calendarDay : undefined)} openFile={openFile} report={report} reload={async () => setTasks(await call<Task[]>('list_tasks'))} />
            : module === 'Code & Projects' ? <section className="module-content">
              <header><h1>Code &amp; Projects</h1>{selectedProject&&selectedProject!=='@projects'&&<button onClick={()=>showGraph('local','projects/'+selectedProject+'/project.yaml')}>Local graph</button>}<button className="primary" onClick={newProject}><Plus /> New project</button></header>
              <select aria-label="Browse project" value={selectedProject} onChange={event => setSelectedProject(event.target.value)}>
                <option value="">Workspace code</option><option value="@projects">Existing project records</option>
                {projects.map(project => <option key={project.folder} value={project.folder}>{project.title}</option>)}
              </select>
              <ProjectBrowser key={selectedProject} folder={selectedProject} project={projects.find(project => project.folder === selectedProject)}
                generation={generation} openSource={openSource} openNote={openFile} report={report} />
            </section>
            : <section className="module-content"><header><h1>{module}</h1><div className="toolbar">
              {module === 'Journal' && <>
                <select aria-label="Journal view" value={journalCalendar ? 'Calendar' : 'List'} onChange={event => setJournalCalendar(event.target.value === 'Calendar')}><option>List</option><option>Calendar</option></select>
                <button disabled={working} onClick={() => void createDocument(undefined, true)}>Today’s journal</button>
              </>}
              <button className="primary" onClick={() => promptEntity(module, module === 'Journal' && journalCalendar ? calendarDay : undefined)}><Plus /> {module === 'Journal' ? 'New meeting' : 'New record'}</button>
            </div></header>
              {module === 'Journal' && journalCalendar ? calendar : <>
                {!visibleFiles.length && <p className="empty">No matching files.</p>}
                <VirtualList rows={visibleFiles} render={file => <button className="item" title={file.path} onClick={() => openFile(file.path)}><FileText /><span>{titleFor(file.path)}<small>{file.path}</small></span></button>} rowHeight={54} />
              </>}
            </section>}
        </div>}
        <div hidden={!active} className={`open-panes ${split}`}>
          {tabs.map(tab => <div key={tab.key} className="pane" hidden={tab.key !== active && tab.key !== second} style={{ order: tab.key === active ? 0 : 1 }}>
            <Suspense fallback={<p className="empty">Opening document…</p>}>{renderTab(tab)}</Suspense>
          </div>)}
        </div>
      </main>
    </div>
    <footer className="statusbar"><button title="Toggle sidebar" onClick={() => setSidebar(!sidebar)}><PanelLeft /></button><span><Folder /> {opened.workspace.name}</span><button onClick={() => selectModule('Source Control')}><GitBranch /> Source control</button><div className="spacer" /><span>{unsaved ? 'Unsaved edits' : 'Local workspace'}</span></footer>
    {notice && <div className="notice" role="status">{notice}<button title="Dismiss" onClick={() => setNotice('')}><X /></button></div>}
    {dialog === 'library-folder' && <Modal title="New library folder" close={() => { if (!working) setDialog(null) }}>
      <form onSubmit={saveLibraryPreferences}>
        <label>Folder path<input value={name} required maxLength={160} placeholder="Hardware/Accelerators" onChange={e => setName(e.target.value)} /></label>
        {notice && <p role="alert" className="warning">{notice}</p>}
        <button className="primary" disabled={working}>Create folder</button>
      </form>
    </Modal>}
    {dialog === 'diagram' && <Modal title="New diagram" close={() => { if (!working) setDialog(null) }}>
      <form onSubmit={event => void createDiagram(event)}>
        <label>Diagram title<input required maxLength={120} value={name} onChange={event => setName(event.target.value)} /></label>
        <label>Type<select value={diagramKind} onChange={event => setDiagramKind(event.target.value as DiagramKind)}>
          <option value="flowchart">Flowchart</option><option value="mindmap">Mind map</option>
        </select></label>
        {notice && <p role="alert" className="warning">{notice}</p>}
        <button className="primary" disabled={working}>Create diagram</button>
      </form>
    </Modal>}
    {dialog === 'project' && <Modal title="New project" close={() => { if (!working) setDialog(null) }}>
      <form onSubmit={event => void createProject(event)}>
        <label>Project name<input value={name} required disabled={working} onChange={event => setName(event.target.value)} /></label>
        <label>Project files<select value={projectMode} disabled={working} onChange={event => setProjectMode(event.target.value as Mode)}>
          <option value="files">Create a folder in the workspace</option>
          <option value="linked">Link an existing local folder or Git checkout</option>
          <option value="git">Clone a Git repository into the project</option>
        </select></label>
        {projectMode === 'git' && <label>Git URL or absolute repository path<input value={projectRemote} required disabled={working} onChange={event => setProjectRemote(event.target.value)} /></label>}
        {notice && <p role="alert" className="warning">{notice}</p>}
        <button className="primary" disabled={working}>{working ? 'Setting up project…' : projectMode === 'linked' ? 'Choose folder' : 'Create project'}</button>
      </form>
    </Modal>}
    {dialog === 'entity' && <Modal title={recordKind ? `New ${recordKind}` : `New ${recordModule.toLowerCase()} record`} close={() => setDialog(null)}>
      <form onSubmit={event => void createDocument(event)}>
        <label>Title<input autoFocus value={name} onChange={event => setName(event.target.value)} required /></label>
        {recordKind && <label>{recordKind === 'meeting' ? 'Meeting date' : 'Due date'}<input type="date" value={recordDay} onChange={event => setRecordDay(event.target.value)} required={recordKind !== 'task'} /></label>}
        <button className="primary" disabled={working}>Create document</button>
      </form>
    </Modal>}
    {dialog === 'quick' && <Modal title="Quick open" close={() => setDialog(null)}><input autoFocus aria-label="Find a file" placeholder="Search file paths" value={filter} onChange={event => setFilter(event.target.value)} />
      <div className="quick-results">{entries.filter(entry => entry.path.toLowerCase().includes(filter.toLowerCase())).slice(0, 30).map(entry => <button className="item" key={entry.path} onClick={() => openFile(entry.path)}><FileText /> {entry.path}</button>)}</div></Modal>}
    {dialog === 'commands' && <Modal title="Commands" close={() => setDialog(null)}>
      <button className="item" disabled={working} onClick={() => { setDialog(null); void importPaper() }}>Import PDF</button>
      <button className="item" onClick={() => promptEntity('Knowledge')}>Create note</button>
      <button className="item" disabled={!scroll.current.length} onClick={() => { const previous = scroll.current.shift(); if (previous) openTab(previous) }}>Reopen closed tab</button>
      <button className="item" onClick={() => { setDialog(null); selectModule('Search') }}>Search workspace</button>
      <button className="item" onClick={() => { setDialog(null); selectModule('Source Control') }}>Open source control</button>
      <button className="item" onClick={() => { setDialog(null); setSidebar(!sidebar) }}>Toggle sidebar</button>
    </Modal>}
  </div>
}

function Modal({ title, children, close }: { title: string; children: ReactNode; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const heading = useId()
  useEffect(() => {
    dialog.current?.showModal()
    dialog.current?.querySelector<HTMLElement>('input, textarea, select')?.focus()
  }, [])
  return <dialog ref={dialog} aria-labelledby={heading} onCancel={event => { event.preventDefault(); close() }}><header><h2 id={heading}>{title}</h2><button title="Close dialog" onClick={close}><X /></button></header>{children}</dialog>
}

function Metadata({ attachPdf, attaching, folders, id, generation, report, onSaved, onDirty, saveRequest }: { attachPdf: (id: string) => Promise<void>; attaching: boolean; folders: string[]; id: string; generation: number; report: (value: unknown) => void; onSaved: () => Promise<void>; onDirty: (dirty: boolean) => void; saveRequest: number }) {
  const [doc, setDoc] = useState<Paper>()
  const baseline = useRef<Paper>(undefined)
  const modified = useRef(false)
  const [busy, setBusy] = useState(false)
  const [changed, setChanged] = useState(false)
  useEffect(() => {
    let cancelled = false
    call<[Paper, string]>('paper_document', { id }).then(([paper]) => {
      if (!cancelled && !modified.current) { setDoc(paper); baseline.current = paper }
    }).catch(error => { if (!cancelled) report(error) })
    return () => { cancelled = true }
  }, [id, generation, report])
  function update(values: Partial<Paper>) {
    if (doc) { modified.current = true; setDoc({ ...doc, ...values }); setChanged(true); onDirty(true) }
  }
  function updateBibliography<K extends keyof Bibliography>(key: K, value: Bibliography[K]) {
    if (doc) update({ bibliographic: { ...doc.bibliographic, [key]: value } })
  }
  async function lookup() {
    if (!doc || !doc.doi.trim() || busy) return
    setBusy(true)
    try {
      const retrieved = await call<Retrieved>('lookup_doi', { doi: doc.doi })
      const bibliographic = { ...doc.bibliographic }
      function copy<K extends keyof Bibliography>(key: K) {
        if (retrieved.bibliographic[key].length) bibliographic[key] = retrieved.bibliographic[key]
      }
      for (const key of Object.keys(bibliographic) as (keyof Bibliography)[]) copy(key)
      update({
        title: retrieved.title ?? doc.title, authors: retrieved.authors.length ? retrieved.authors : doc.authors,
        year: retrieved.year ?? doc.year, doi: retrieved.doi, bibliographic,
      })
      report('Crossref metadata retrieved. Review the fields and save when ready.')
    } catch (error) { report(error) }
    finally { setBusy(false) }
  }
  async function save() {
    const original = baseline.current
    if (!doc || !original || busy || !changed) return
    setBusy(true)
    try {
      const normalize = (values: string[]) => [...new Set(values.map(value => value.trim()).filter(Boolean))]
      const paper = {
        ...doc, title: doc.title.trim(), doi: doc.doi.trim(), authors: normalize(doc.authors),
        tags: normalize(doc.tags), collections: normalize(doc.collections),
        bibliographic: { ...doc.bibliographic, keywords: normalize(doc.bibliographic.keywords) },
      }
      const editable = ['title', 'doi', 'authors', 'year', 'status', 'tags', 'collections', 'bibliographic', 'notes'] as const
      const saved = await updatePaper(id, latest => {
        const merged = { ...latest }
        function apply<K extends typeof editable[number]>(key: K) {
          const before = JSON.stringify(original![key])
          const desired = JSON.stringify(paper[key])
          const current = JSON.stringify(latest[key])
          if (desired === before) return
          if (current !== before && current !== desired) {
            throw new Error(`The article field “${key}” changed elsewhere. Review your changes before saving.`)
          }
          merged[key] = paper[key]
        }
        editable.forEach(apply)
        return merged
      })
      modified.current = false
      baseline.current = saved
      setDoc(saved)
      setChanged(false)
      onDirty(false)
      await onSaved()
      report('Article metadata saved')
    } catch (error) { report(error) }
    finally { setBusy(false) }
  }
  useEffect(() => { if (saveRequest) void save() }, [saveRequest])
  if (!doc) return <p className="empty">Loading article metadata…</p>
  return <form className="metadata" onSubmit={event => { event.preventDefault(); void save() }}><h1>Article metadata</h1>{!doc.checksum && <button type="button" disabled={attaching || changed} onClick={() => void attachPdf(id)}>Attach PDF</button>}<fieldset disabled={busy}>
    <label>Title<input value={doc.title} required onChange={e => update({ title: e.target.value })} /></label>
    <label>Authors <small>Use a semicolon between names.</small><input value={doc.authors.join(';')} onChange={e => update({ authors: e.target.value.split(';') })} /></label>
    <div className="field-row"><label>Year<input type="number" min="1" max="9999" value={doc.year ?? ''} onChange={e => update({ year: e.target.value ? Number(e.target.value) : null })} /></label>
      <label>Reading status<select value={doc.status} onChange={e => update({ status: e.target.value })}>{paperStatuses.map(status => <option key={status}>{status}</option>)}</select></label></div>
    <div className="field-row doi-row"><label>DOI<input value={doc.doi} onChange={e => update({ doi: e.target.value })} /></label><button type="button" disabled={!doc.doi.trim()} onClick={() => void lookup()}>Retrieve from Crossref</button></div>
    {doc.bibliographic.source && <small>Metadata retrieved from {doc.bibliographic.source}. Fields are editable.</small>}
    <details><summary>Publication details</summary><div className="settings-fields">
      {([
        ['venue', 'Journal or conference'], ['publisher', 'Publisher'], ['publication_type', 'Publication type'],
        ['publication_date', 'Publication date'], ['volume', 'Volume'], ['issue', 'Issue'], ['pages', 'Pages'],
        ['url', 'URL'], ['language', 'Language'],
      ] as const).map(([key, label]) => <label key={key}>{label}<input value={doc.bibliographic[key]} onChange={event => updateBibliography(key, event.target.value)} /></label>)}
      <label>Keywords<input value={doc.bibliographic.keywords.join(',')} onChange={event => updateBibliography('keywords', event.target.value.split(','))} /></label>
      <label>Abstract<textarea rows={5} value={doc.bibliographic.abstract_text} onChange={event => updateBibliography('abstract_text', event.target.value)} /></label>
    </div></details>
    <label>Tags <small>Separate with commas.</small><input value={doc.tags.join(',')} onChange={e => update({ tags: e.target.value.split(',') })} /></label>
    <label>Library folders <small>Separate folder paths with commas. Use / for subfolders.</small><input value={doc.collections.join(', ')} onChange={e => update({ collections: e.target.value.split(',').map(value => value.trimStart()) })} /></label>
    {!!folders.length && <select aria-label="Add to library folder" value="" onChange={event => {
      const folder = event.target.value
      if (folder) update({ collections: [...new Set([...doc.collections.filter(Boolean), folder])] })
    }}><option value="">Add to library folder</option>
      {folders.filter(folder => !doc.collections.includes(folder)).map(folder => <option key={folder} value={folder}>{folder}</option>)}
    </select>}
    <label>Article notes<textarea rows={6} value={doc.notes} onChange={e => update({ notes: e.target.value })} /></label>
    <label>Citation key<input readOnly value={doc.citation_key} /></label>
    <button className="primary" disabled={!changed}>Save metadata</button>
  </fieldset></form>
}

function SearchPanel({ openFile, report }: { openFile: (path: string) => void; report: (value: unknown) => void }) {
  const [query, setQuery] = useState('')
  const [hits, setHits] = useState<Hit[]>()
  const [pending, setPending] = useState(false)
  async function run(rebuild = false) {
    setPending(true)
    try { setHits(await call<Hit[]>('search', { query, rebuild })); if (rebuild) report('Search index rebuilt') }
    catch (error) { report(error) }
    finally { setPending(false) }
  }
  return <section className="module-content"><header><h1>Search workspace</h1><button disabled={pending} onClick={() => void run(true)}>Rebuild index</button></header>
    <form className="search-form" onSubmit={event => { event.preventDefault(); void run() }}><input autoFocus aria-label="Search terms" placeholder="Search file names and text" value={query} onChange={event => setQuery(event.target.value)} /><button className="primary" disabled={pending}><Search /> Search</button></form>
    {pending && <p className="empty">Searching workspace…</p>}
    {hits && !hits.length && !pending && <p className="empty">No matching files.</p>}
    <VirtualList rows={hits ?? []} rowHeight={65} render={hit => <button className="item" onClick={() => openFile(hit.path)}><Search /><span>{hit.path}<small>{hit.snippet}</small></span></button>} />
  </section>
}

function TaskBoard({ tasks, view, setView, calendar, dirty, create, openFile, report, reload }: {
  tasks: Task[]; view: string; setView: (view: string) => void; calendar: ReactNode
  dirty: Record<string, boolean>; create: () => void; reload: () => Promise<void>
  openFile: (path: string) => void; report: (value: unknown) => void
}) {
  const [pending, setPending] = useState('')
  async function move(task: Task, status: string) {
    setPending(task.path)
    try {
      await call('set_task_status', { path: task.path, status, revision: task.revision })
      await reload()
    } catch (error) { report(error) }
    finally { setPending('') }
  }
  function card(task: Task) {
    return <article className="task-card" key={task.path}>
      <button className="item" onClick={() => openFile(task.path)}><ClipboardList /><span>{task.title}</span></button>
      <div>{task.priority && <small>{task.priority} priority</small>}{task.due && <small className={task.status !== 'Done' && task.due < localDay() ? 'overdue' : ''}>Due {task.due}</small>}</div>
      <select aria-label={`${task.title} status`} disabled={!!pending || !!dirty[task.path]} value={taskStatuses.includes(task.status) ? task.status : ''} onChange={event => void move(task, event.target.value)}>
        {!taskStatuses.includes(task.status) && <option value="" disabled>Unclassified</option>}
        {taskStatuses.map(status => <option key={status}>{status}</option>)}
      </select>
    </article>
  }
  const unclassified = tasks.filter(task => !taskStatuses.includes(task.status))
  return <section className="module-content">
    <header><h1>Tasks</h1><div className="toolbar"><select aria-label="Task view" value={view} onChange={event => setView(event.target.value)}><option>Board</option><option>List</option><option>Calendar</option></select><button className="primary" onClick={create}><Plus /> New task</button></div></header>
    {view !== 'Calendar' && !tasks.length && <p className="empty">Create a task to start tracking work.</p>}
    {view === 'Calendar' ? calendar : <div className="task-scroll">
      {view === 'List' ? <div className="task-list">{tasks.map(card)}</div> : <>
        <div className="task-board">{taskStatuses.map(status => <section key={status}><h2>{status}</h2>{tasks.filter(task => task.status === status).map(card)}</section>)}</div>
        {unclassified.length > 0 && <section><h2>Unclassified</h2>{unclassified.map(card)}</section>}
      </>}
    </div>}
  </section>
}

function GitPanel({ snapshot,report, unsaved, generation }: { snapshot:()=>void; report: (value: unknown) => void; unsaved: boolean; generation: number }) {
  const [status, setStatus] = useState('')
  const [view, setView] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [trusted, setTrusted] = useState(false)
  async function action(action: string, argument = '') {
    setBusy(true)
    setError('')
    try {
      const result = await call<string>('git_action', { action, argument })
      if (action === 'status') setStatus(result)
      else if (action === 'init' || action.startsWith('commit') || ['fetch', 'pull', 'push'].includes(action)) {
        if (action.startsWith('commit')) { report(`Commit ${result.trim()}`); setMessage('') }
        if (['fetch', 'pull', 'push'].includes(action)) report(`Git ${action} completed`)
        setStatus(await call<string>('git_action', { action: 'status', argument: '' }))
      } else setView(result || 'No changes.')
    } catch (error) { setError(String(error)) }
    finally { setBusy(false) }
  }
  async function push() {
    if (busy || unsaved) return
    setBusy(true)
    setError('')
    try {
      const preview = await call<string>('git_action', { action: 'push-preview', argument: '' })
      if (window.confirm(preview)) await action('push', preview)
    } catch (error) { setError(String(error)) }
    finally { setBusy(false) }
  }
  useEffect(() => { if (trusted && !busy) void action('status') }, [generation, trusted])
  return <section className="module-content git"><header><h1>Source control</h1><button onClick={snapshot}>Research snapshots</button>{trusted && <button disabled={busy} onClick={() => void action('status')}>Refresh status</button>}</header>
    {!trusted ? <div><p>Git can use repository configuration and installed helpers. Enable it for a repository you trust.</p><button className="primary" onClick={() => setTrusted(true)}><GitBranch /> Enable Git for this workspace session</button></div> : <>
      <div className="toolbar">
        <button disabled={busy} onClick={() => void action('init')}>Initialize Git</button>
        <button disabled={busy} onClick={() => void action('diff')}>Unstaged diff</button>
        <button disabled={busy} onClick={() => void action('staged')}>Staged diff</button>
        <button disabled={busy} onClick={() => void action('history')}>History</button>
        <button disabled={busy} onClick={() => void action('fetch')}>Fetch</button>
        <button disabled={busy || unsaved} onClick={() => { if (window.confirm('Fast-forward the current branch from its upstream?')) void action('pull') }}>Pull</button>
        <button disabled={busy || unsaved} onClick={() => void push()}>Push</button>
      </div>
      {error && <p className="warning" role="alert">{error}</p>}
      {status && <><h2>Workspace changes</h2><pre>{status}</pre>
        <form className="commit-form" onSubmit={event => { event.preventDefault(); if (window.confirm('Stage and commit the workspace changes shown above?')) void action('commit-all', message) }}>
          <label>Commit message<input required value={message} onChange={event => setMessage(event.target.value)} /></label>
          {unsaved && <p>Save open documents before committing.</p>}
          <button className="primary" disabled={busy || unsaved || !message.trim()}><CircleCheck /> Commit All</button>
          <button type="button" disabled={busy || unsaved || !message.trim()} onClick={() => void action('commit', message)}>Commit staged</button>
        </form></>}
      {view && <pre className="git-output">{view}</pre>}
    </>}
  </section>
}

const Preview = lazy(() => import('./latex/Preview'))
const isPreview = '__TAURI_INTERNALS__' in window && getCurrentWindow().label.startsWith('preview-')
createRoot(document.getElementById('root')!).render(
  isPreview ? <Suspense fallback={null}><Preview /></Suspense> : <App />,
)
