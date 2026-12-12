import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  esc,
  parseTable,
  nextLabel,
  parseData,
  grid,
  plot,
  table,
  scan,
  template,
  problems,
  diagnostics,
  bibKeys,
} from '../src/latex/model.ts'
test('CSV, pasted TSV and safe table cells', () => {
  const rows = parseData('A,B\r\n"1,2","a ""quote"""\r\n3,5%')
  assert.deepEqual(rows, [
    ['A', 'B'],
    ['1,2', 'a "quote"'],
    ['3', '5%'],
  ])
  assert.deepEqual(parseData('A\tB\n1\t2'), [
    ['A', 'B'],
    ['1', '2'],
  ])
  assert.throws(() => parseData('x,y\n1'))
  assert.throws(() => parseData('x,y\n"1,2'))
  assert.equal(
    grid(
      [
        ['a', 'b'],
        ['c', 'd'],
      ],
      true,
    ),
    'a & b \\\\\nc & d',
  )
  assert.match(table(rows, 'x & y', 'tab:test', 'll'), /5\\%/)
  assert.equal(esc('a_b & c#1'), 'a\\_b \\& c\\#1')
})
test('plot requires complete numeric data', () => {
  const data = parseData('x,y\n1,5\n3,4')
  assert.match(plot(data, 0, 1, 'mark=*'), /\(1,5\) \(3,4\)/)
  assert.equal(plot([...data, ['4', '']], 0, 1, 'ybar'), '')
})
test('outline and bibliography coverage across files', () => {
  const main = template('IEEE conference', 'A&B', 'X')
  const sources = {
    'main.tex': main + '\\cite{a,b}\n\\ref{t}\n% \\ref{ignored}',
    'part.tex': '\\label{t}',
    'refs.bib': '@article{a,\n title={A}\n}',
  }
  assert.deepEqual(bibKeys(sources['refs.bib']), ['a'])
  assert.equal(scan(sources).filter((i) => i.kind === 'section').length, 4)
  assert.deepEqual(problems(sources), ['Unknown citation b'])
  assert.equal(diagnostics('./part.tex:3: Undefined control sequence\nok\nLaTeX Warning: Missing').length, 2)
})
test('large thesis index', () => {
  const sources = Object.fromEntries(
    Array.from({ length: 200 }, (_, i) => [
      i + '.tex',
      '\\chapter{Chapter ' +
        i +
        '}\n' +
        Array.from({ length: 20 }, (_, j) => '\\cite{ref' + (i * 20 + j) + '}').join('\n'),
    ]),
  )
  sources['refs.bib'] = Array.from(
    { length: 4000 },
    (_, i) => '@article{ref' + i + ', title={Experiment}}',
  ).join('\n')
  const start = performance.now()
  assert.deepEqual(problems(sources), [])
  if (process.env.TEX_BENCH) console.log('200 chapters and 4000 citations', performance.now() - start, 'ms')
})
test('only round-trip supported tables and keep exact decimals', () => {
  const original = table(
    [
      ['X', 'Y'],
      ['one', '2'],
    ],
    'Control & treatment',
    'tab:1',
    'lr',
  )
  assert.equal(parseTable(original).caption, 'Control & treatment')
  assert.equal(parseTable(original.replace('one', '\\multirow{2}{*}{one}')), undefined)
  assert.equal(nextLabel('tab', { 'paper.tex': original }), 'tab:2')
  assert.match(
    plot(
      [
        ['X', 'Y'],
        ['001', '1.234567890123456789'],
      ],
      0,
      1,
      'only marks',
    ),
    /1\.234567890123456789/,
  )
})
