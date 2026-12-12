import { CalendarDays, ChevronLeft, ChevronRight, Plus } from 'lucide-react'
import { localDay } from './api'

export type CalendarKind = 'meeting' | 'task' | 'deadline'
export type CalendarEvent = { path: string; title: string; date: string; kind: CalendarKind; done?: boolean }

const labels: Record<CalendarKind, string> = { meeting: 'Meeting', task: 'Task', deadline: 'Deadline' }
const monthFormat = new Intl.DateTimeFormat(undefined, { month: 'long', year: 'numeric' })
const dayFormat = new Intl.DateTimeFormat(undefined, { weekday: 'long', month: 'long', day: 'numeric' })

function parseDay(day: string) {
  return new Date(`${day}T12:00:00`)
}

export function addDays(day: string, amount: number) {
  const date = parseDay(day)
  date.setDate(date.getDate() + amount)
  return localDay(date)
}

export function isCalendarDay(value: string | null): value is string {
  return !!value && /^\d{4}-\d{2}-\d{2}$/.test(value) && localDay(parseDay(value)) === value
}

export function Calendar({ events, day, selectDay, open, create }: {
  events: CalendarEvent[]; day: string; selectDay: (day: string) => void
  open: (path: string) => void; create: (kind: CalendarKind, day: string) => void
}) {
  const month = parseDay(day)
  month.setDate(1)
  const first = localDay(month)
  const start = addDays(first, -((month.getDay() + 6) % 7))
  const today = localDay()
  const byDate = new Map<string, CalendarEvent[]>()
  for (const event of events) {
    const items = byDate.get(event.date)
    if (items) items.push(event)
    else byDate.set(event.date, [event])
  }
  const scheduled = byDate.get(day) ?? []
  function moveMonth(amount: number) {
    const next = parseDay(first)
    next.setMonth(next.getMonth() + amount)
    selectDay(localDay(next))
  }
  return <div className="calendar-scroll">
    <div className="calendar-toolbar toolbar">
      <button aria-label="Previous month" onClick={() => moveMonth(-1)}><ChevronLeft /></button>
      <h2>{monthFormat.format(month)}</h2>
      <button aria-label="Next month" onClick={() => moveMonth(1)}><ChevronRight /></button>
      <button onClick={() => selectDay(today)}>Today</button>
    </div>
    <div className="calendar-grid">
      {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map(weekday => <span className="calendar-weekday" key={weekday}>{weekday}</span>)}
      {Array.from({ length: 42 }, (_, index) => {
        const date = addDays(start, index)
        const items = byDate.get(date) ?? []
        return <button key={date} className={date.slice(0, 7) === first.slice(0, 7) ? 'calendar-day' : 'calendar-day outside-month'}
          aria-pressed={date === day} aria-current={date === today ? 'date' : undefined}
          aria-label={`${dayFormat.format(parseDay(date))}, ${items.length} scheduled`} onClick={() => selectDay(date)}>
          <span>{Number(date.slice(-2))}</span>
          {items.slice(0, 2).map(event => <span key={event.path} className={`calendar-event ${event.kind}`}>{event.title}</span>)}
          {items.length > 2 && <small>+{items.length - 2}</small>}
        </button>
      })}
    </div>
    <section className="calendar-agenda" aria-label="Selected date">
      <h2>{dayFormat.format(parseDay(day))}</h2>
      <div className="toolbar">{(['task', 'deadline', 'meeting'] as const).map(kind =>
        <button key={kind} onClick={() => create(kind, day)}><Plus /> New {kind}</button>
      )}</div>
      {scheduled.length === 0 && <p className="empty">Nothing scheduled for this date.</p>}
      {scheduled.map(event => <button className="item" key={event.path} onClick={() => open(event.path)}>
        <CalendarDays /><span>{event.title}<small>{labels[event.kind]}{event.done && ' · Done'}</small></span><ChevronRight />
      </button>)}
    </section>
  </div>
}
