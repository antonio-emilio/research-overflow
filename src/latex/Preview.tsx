import { useCallback, useEffect, useRef, useState } from 'react'
import { emitTo, listen } from '@tauri-apps/api/event'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { PanelRightClose } from 'lucide-react'
import { Reader, type ReadingView } from '../Reader'
import { call } from '../api'
import './studio.css'

type Point = { page: number; x: number; y: number }
type State = { id: string; token: string; dark: boolean; point?: Point; status: string; view?: ReadingView }
type Message = 'closed' | 'ready' | { view: ReadingView } | { reverse: Point; token: string }

export function usePreview(
  data: State,
  title: string,
  reverse: (point: Point) => void,
  report: (e: unknown) => void,
) {
  const [sessionId] = useState(() => crypto.randomUUID())
  const label = 'preview-' + sessionId
  const [detached, setDetached] = useState(false)
  const [opening, setOpening] = useState(false)
  const [subscribed, subscribe] = useState(false)
  const view = useRef<ReadingView | undefined>(undefined)
  const onReverse = useRef(reverse)
  onReverse.current = reverse
  const remember = useCallback((next: ReadingView) => {
    view.current = next
  }, [])
  const latest = useRef(data)
  latest.current = data
  const dock = useCallback(() => call('preview_window', { action: 'dock', sessionId }), [sessionId])
  useEffect(() => {
    let stopped = false
    const listener = listen<Message>(
      label,
      ({ payload }) => {
        if (stopped) return
        if (payload === 'closed') {
          setDetached(false)
          setOpening(false)
        } else if (payload === 'ready') {
          setDetached(true)
          setOpening(false)
        } else if ('view' in payload) remember(payload.view)
        else if (latest.current.token === payload.token) {
          onReverse.current(payload.reverse)
          void call('preview_window', { action: 'editor', sessionId }).catch(report)
        }
      },
      { target: 'main' },
    )
    void listener
      .then(() => {
        if (!stopped) subscribe(true)
      })
      .catch(report)
    return () => {
      stopped = true
      void listener.then((stop) => stop()).catch(() => {})
      void dock().catch(() => {})
    }
  }, [label, sessionId, remember, dock, report])
  useEffect(() => {
    if (detached) void emitTo(label, 'pdf-state', { ...data, view: view.current }).catch(report)
  }, [label, detached, data.id, data.dark, data.point, data.token, data.status, report])
  useEffect(() => {
    if (!opening) return
    const timeout = setTimeout(() => {
      setOpening(false)
      void dock().catch(report)
      report('PDF window did not respond.')
    }, 15000)
    return () => clearTimeout(timeout)
  }, [opening, dock, report])
  async function toggle() {
    if (detached) {
      await dock()
      return
    }
    setOpening(true)
    try {
      await call('preview_window', { action: 'open', sessionId, title })
    } catch (e) {
      setOpening(false)
      throw e
    }
  }
  return { detached, toggle, disabled: opening || !subscribed, initial: view.current, remember }
}

export default function Preview() {
  const label = getCurrentWindow().label
  const [data, update] = useState<State>()
  const [error, show] = useState('')
  const report = useCallback((e: unknown) => show(String(e)), [])
  const send = useCallback(
    (payload: Message) => void emitTo('main', label, payload).catch(report),
    [label, report],
  )
  const remember = useCallback((view: ReadingView) => send({ view }), [send])
  useEffect(() => {
    const listener = listen<State>(
      'pdf-state',
      ({ payload }) => {
        document.documentElement.dataset.theme = payload.dark ? 'dark' : 'light'
        update(payload)
      },
      { target: label },
    )
    void listener.then(() => send('ready')).catch(report)
    return () => {
      void listener.then((stop) => stop()).catch(() => {})
    }
  }, [label, send, report])
  useEffect(() => show(''), [data?.token])
  return (
    <div className="lt lt-detached">
      <div className="lt-row">
        <button
          onClick={() =>
            void call('preview_window', { action: 'dock', sessionId: label.slice(8) }).catch(report)
          }
        >
          <PanelRightClose /> Dock PDF
        </button>
        <small>{data?.status || 'Opening PDF…'}</small>
      </div>
      {error && <p className="warning">{error}</p>}
      <section className="lt-pdf">
        {data && (
          <Reader
            path={data.id}
            connections={() => 0}
            graph={() => {}}
            report={report}
            compiled={{
              ...data,
              initial: data.view,
              remember,
              reverse: (page, x, y) => send({ reverse: { page, x, y }, token: data.token }),
            }}
          />
        )}
      </section>
    </div>
  )
}
