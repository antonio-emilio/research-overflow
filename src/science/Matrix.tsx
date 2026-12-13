import { useState } from 'react'
import { type Shared, fields, options } from './Studio'
import { type Entity } from '../graph/model'
import { type Matrix, uid, valid, tableTex } from './model'
import { csv, exportText } from '../planning/io'
export default function MatrixEditor({
  m,
  edit,
  index,
  papers,
  source,
  read,
  visit,
  fail,
}: Shared & { m: Matrix; source?: Entity }) {
  const [row, pick] = useState(''),
    [col, choose] = useState(''),
    [q, query] = useState(''),
    [sort, order] = useState('')
  const [offset, move] = useState(0)
  const byId = new Map(papers.map((p) => [p.id, p]))
  const paper = (id: string) => byId.get(id)
  const change = (action: string, f: (x: Matrix) => void, detail = '') =>
    edit(m.id, action, (s) => f(s.matrices.find((x) => x.id === m.id)!), detail)
  const column = m.columns.find((c) => c.id === col),
    key = row + '/' + col,
    cell = m.cells[key]
  const rows = m.rows
    .map((id) => [
      id,
      paper(id)?.title || 'Missing ' + id,
      ...m.columns.map((c) => m.cells[id + '/' + c.id]?.value || ''),
    ])
    .filter((r) => r.join(' ').toLowerCase().includes(q.toLowerCase()))
  if (sort) rows.sort((a, b) => a[+sort].localeCompare(b[+sort], undefined, { numeric: true }))
  const table = [['Paper ID', 'Title', ...m.columns.map((c) => c.title)], ...rows]
  return (
    <>
      <h2>
        {m.title} · {rows.length} papers
      </h2>
      <select
        value=""
        onChange={(e) => {
          const id = e.target.value
          if (id) void change('Add paper', (x) => x.rows.push(id), id)
        }}
      >
        <option value="">Add library paper</option>
        {papers
          .filter((p) => !m.rows.includes(p.id))
          .map((p) => (
            <option key={p.id} value={p.id}>
              {p.title}
            </option>
          ))}
      </select>
      {source?.parent && (
        <p>
          Selected passage · {source.meta.quote}{' '}
          <select
            value=""
            onChange={(e) => {
              pick(source.parent!)
              choose(e.target.value)
            }}
          >
            <option value="">Extract to column</option>
            {m.columns.map((c) => (
              <option key={c.id} value={c.id}>
                {c.title}
              </option>
            ))}
          </select>
        </p>
      )}
      <details>
        <summary>Add column</summary>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            const v = fields(e.currentTarget)
            void change('Add column', (x) => {
              const choices = v.options
                .split(',')
                .map((t) => t.trim())
                .filter(Boolean)
              if (v.type === 'Choice' && !choices.length) throw Error('Enter choices')
              x.columns.push({ id: uid(), title: v.title, type: v.type, options: choices })
            })
          }}
        >
          <input required name="title" placeholder="Heading" />
          <select name="type">{options(['Text', 'Number', 'Boolean', 'Date', 'Choice'])}</select>
          <input name="options" placeholder="Choices, comma separated" />
          <button>Add</button>
        </form>
      </details>
      {column && row && (
        <form
          key={key + JSON.stringify(cell) + source?.id}
          onSubmit={(e) => {
            e.preventDefault()
            const v = fields(e.currentTarget)
            void change(
              'Extract cell',
              (x) => {
                if (!valid(column, v.value)) throw Error('Invalid ' + column.type)
                if (!x.rows.includes(row)) x.rows.push(row)
                x.cells[key] = {
                  value: v.value,
                  note: v.note,
                  sources: [...new FormData(e.currentTarget).getAll('sources')].map(String),
                }
              },
              key + ' ' + JSON.stringify(v),
            )
          }}
        >
          <strong>
            {paper(row)?.title} / {column.title}
          </strong>
          {['Choice', 'Boolean'].includes(column.type) ? (
            <select name="value" defaultValue={cell?.value}>
              <option />
              {options(column.type === 'Boolean' ? ['Yes', 'No'] : column.options)}
            </select>
          ) : (
            <textarea
              name="value"
              placeholder={column.type}
              defaultValue={
                cell?.value ?? (source?.parent === row && column.type === 'Text' ? source.meta.quote : '')
              }
            />
          )}
          <input name="note" defaultValue={cell?.note} placeholder="Interpretation" />
          {[
            ...new Set([
              ...(cell?.sources || []),
              ...[...index.nodes.values()]
                .filter((n) => n.parent === row || ['evidence', 'figure', 'table'].includes(n.type))
                .map((n) => n.id),
            ]),
          ].map((id) => (
            <div key={id}>
              <label>
                <input
                  type="checkbox"
                  name="sources"
                  value={id}
                  defaultChecked={id === source?.id || cell?.sources.includes(id)}
                />
                {index.nodes.get(id)?.title || 'Missing ' + id}
              </label>
              <button type="button" onClick={() => visit(id)}>
                Source
              </button>
            </div>
          ))}
          <button>Save cell</button>
          <button type="button" onClick={() => choose('')}>
            Close
          </button>
        </form>
      )}
      <input
        placeholder="Filter rows"
        value={q}
        onChange={(e) => {
          move(0)
          query(e.target.value)
        }}
      />
      <button onClick={() => exportText('csv', csv(table)).catch(fail)}>CSV</button>
      <button onClick={() => exportText('json', JSON.stringify(m, null, 2)).catch(fail)}>
        JSON with evidence
      </button>
      <button onClick={() => exportText('tex', tableTex(table.map((r) => r.slice(1)))).catch(fail)}>
        LaTeX
      </button>
      <details>
        <summary>Synthesis · filtered rows</summary>
        <p>Descriptive summaries only. Check units and experimental conditions before comparing.</p>
        {m.columns.map((c, i) => {
          const values = rows.map((r) => r[i + 2]).filter(Boolean)
          const freq = new Map<string, number>()
          values.forEach((v) => freq.set(v, (freq.get(v) || 0) + 1))
          return (
            <p key={c.id}>
              {c.title} · {rows.length - values.length} missing ·{' '}
              {c.type === 'Number' && values.length
                ? 'Mean ' + (values.reduce((n, v) => n + Number(v), 0) / values.length).toPrecision(5)
                : [...freq]
                    .sort((a, b) => b[1] - a[1])
                    .slice(0, 5)
                    .map(([k, n]) => k + ' (' + n + ')')
                    .join(', ')}
            </p>
          )
        })}
      </details>
      {rows.length > 50 && (
        <div>
          <button disabled={!offset} onClick={() => move(offset - 50)}>
            Previous
          </button>
          {offset + 1}–{Math.min(rows.length, offset + 50)}
          <button disabled={offset + 50 >= rows.length} onClick={() => move(offset + 50)}>
            Next
          </button>
        </div>
      )}
      <div style={{ overflow: 'auto', maxHeight: '52vh' }}>
        <table>
          <thead>
            <tr>
              {table[0].slice(1).map((h, i) => (
                <th key={i}>
                  <button onClick={() => order(String(i + 1))}>{h}</button>
                  <small>{rows.filter((r) => r[i + 1]).length} filled</small>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(offset, offset + 50).map(([id, title, ...values]) => (
              <tr key={id}>
                <td>
                  <button onClick={() => paper(id) && read(paper(id)!)}>{title}</button>
                </td>
                {m.columns.map((c, i) => (
                  <td key={c.id}>
                    <button
                      onClick={() => {
                        pick(id)
                        choose(c.id)
                      }}
                    >
                      {values[i] || '＋'} {m.cells[id + '/' + c.id]?.sources.length ? '◆' : ''}
                    </button>
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
