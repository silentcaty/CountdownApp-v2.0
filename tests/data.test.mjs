import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fresh, write, merge, set, history, readState, validate, getPreferences, plans, statistics } from '../web/src/data.ts'
import { presets } from '../web/src/timer.ts'

const record = { start: 123, end: 456, focus: 110, completed: true, rests: 1, task: '读书', name: '测试' }
const key = 'h:' + '1'.repeat(32)
test('a new device does not overwrite stored preferences with factory values', () => {
  const a = fresh(), b = fresh()
  set(a, 'theme', 'dark')
  set(b, 'goal', 60)
  a.library = merge(a.library, b.library)
  const c = readState(JSON.stringify(a))
  assert.equal(getPreferences(c).theme, 'dark')
  assert.equal(getPreferences(c).goal, 60)
  assert.equal(plans(c).classic.total, 5400)
})
test('concurrent edits converge, tombstones remain after a late offline sync', () => {
  const a = fresh(), b = fresh()
  write(a, key, record, 1)
  write(a, 's:volume', 40, 2)
  write(b, 's:volume', 70, 2)
  write(b, 'p:' + b.device, presets.deep, 2)
  const ab = merge(a.library, b.library)
  assert.deepEqual(ab, merge(b.library, a.library))
  assert.deepEqual(ab, merge(ab, ab))
  write(b, key, null, 3)
  a.library = merge(b.library, ab)
  assert.equal(history(a).length, 0)
  assert.equal(plans(a)[b.device].name, presets.deep.name)
})
test('imports reject invalid entries and unknown settings before any writes', () => {
  const s = fresh()
  for (const changes of [{ [key]: { value: { ...record, task: 'a'.repeat(81) } } },
    { 's:sound': { value: '../relative.wav' } }, { 'p:classic': { value: null } },
    { 's:goal': { value: -2 } }, { 's:password': { value: 'secret' } }, { constructor: { value: false } }]) {
    for (const v of Object.values(changes)) Object.assign(v, { by: s.device, at: 1 })
    assert.throws(() => validate({ version: 3, records: changes }))
  }
  assert.throws(() => validate(JSON.parse('{"version":3,"records":{"__proto__":{}}}')))
  assert.deepEqual(s.library.records, {})
})
test('daily totals use local calendar days, count partial time separately and preserve yesterday streak', () => {
  const now = new Date(2026, 0, 1, 0, 10)
  const entries = [0, 1, 2, 4].map(i => ({ ...record, end: +new Date(2026, 0, 1 - i), completed: i > 0 }))
  const result = statistics(entries, now)
  assert.equal(result.streak, 2)
  assert.equal(result.today.seconds, 110)
  assert.equal(result.today.count, 0)
  assert.equal(result.chart.length, 7)
})
