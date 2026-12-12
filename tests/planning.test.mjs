import { test } from 'node:test'
import assert from 'node:assert/strict'
import { template, validate, shift, progress, schedule, changes, item, add } from '../src/planning/model.ts'
test('planning constraints, hierarchy, movement and baseline variance', () => {
  const plan = template('Research', 'Three-year PhD', '2026-12-12')
  validate(plan)
  const [objective, first, next] = plan.items
  assert.equal(schedule(plan.items).conflicts.length, 0)
  const base = structuredClone(plan)
  plan.items[1] = shift(first, 5, 'end')
  assert.equal(schedule(plan.items).conflicts.length, 1)
  assert.match(changes(plan, base)[1], /duration 5d/)
  assert.equal(shift(first, -2).end, add(first.end, -2))
  first.deps = [{ target: next.id, type: 'FS', lag: 0, soft: false }]
  assert.throws(() =>
    validate(base.items === plan.items ? base : { ...plan, items: [objective, first, next] }),
  )
  assert.throws(() => validate({ ...plan, items: [{ ...first, start: '2026-02-30', deps: [] }] }))
  objective.parent = next.id
  assert.throws(() => validate(plan))
})
test('shared tasks and explicit milestone acceptance', () => {
  const plan = template('Research', 'Blank', '2026-12-12')
  const a = item('2026-12-12', 'Objective', 'Work'),
    b = item(a.start, 'Work package', 'B'),
    c = item(a.start, 'Activity', 'C'),
    m = item(a.start, 'Milestone', 'Checkpoint')
  a.mode = 'Weighted'
  b.weight = 3
  b.parent = a.id
  c.parent = a.id
  b.mode = 'Tasks'
  b.links = ['a', 'b']
  c.mode = 'Manual'
  c.progress = 100
  plan.items = [a, b, c, m]
  validate(plan)
  const tasks = new Map([
    ['a', 'Done'],
    ['b', 'Doing'],
  ])
  assert.equal(progress(plan.items, tasks).get(a.id), 63)
  c.mode = 'Tasks'
  c.links = ['a']
  assert.equal(progress(plan.items, tasks).get(a.id), 50)
  m.progress = 100
  assert.equal(progress(plan.items, tasks).get(m.id), 0)
  m.status = 'Completed'
  assert.equal(progress(plan.items, tasks).get(m.id), 100)
})
test('four dependency types, signed offsets and informational links', () => {
  const a = item('2026-01-01', 'Activity', 'A'),
    b = item('2026-01-02', 'Activity', 'B')
  for (const [type, lag, conflict] of [
    ['FS', 0, true],
    ['FS', -13, false],
    ['FF', 2, true],
    ['SS', 1, false],
    ['SF', 0, false],
  ]) {
    b.deps = [{ target: a.id, type, lag, soft: false }]
    assert.equal(schedule([a, b]).conflicts.length, Number(conflict))
    b.deps[0].soft = true
    assert.equal(schedule([a, b]).conflicts.length, 0)
  }
})
test('multi-year scale', { skip: !process.env.PLAN_BENCH }, () => {
  const tasks = new Map(Array.from({ length: 5000 }, (_, i) => [String(i), i % 2 ? 'Todo' : 'Done']))
  const begin = performance.now()
  for (let k = 0; k < 3; k++) {
    const plan = template('Study', 'Blank', '2026-01-01')
    for (let i = 0; i < 1000; i++) {
      const row = item(
        add('2026-01-01', i),
        i % 5 === 0 ? 'Milestone' : i % 5 === 1 ? 'Deliverable' : 'Activity',
        'Record ' + i,
      )
      row.mode = 'Tasks'
      row.links = Array.from({ length: 5 }, (_, j) => String(5 * i + j))
      if (i) row.deps = [{ type: 'SS', target: plan.items.at(-1).id, lag: 1, soft: false }]
      plan.items.push(row)
    }
    validate(plan)
    assert.equal(schedule(plan.items).critical.size, 1000)
    assert.equal(progress(plan.items, tasks).size, 1000)
  }
  console.log('Three roadmaps, 3000 records and 5000 tasks in ms', performance.now() - begin)
})
